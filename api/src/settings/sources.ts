import type { AddSourceBody, Source, SourceCadence, SourceKind } from '@news/shared';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { type Orm, schema } from '../db';
import { parseFeed } from '../pipeline/feed';
import { fetchFeed } from '../pipeline/fetch';
import { type Actor, Refused, changeRow } from './changes';

// The operations on a source. Each does one thing, refuses what would break a rule by throwing Refused, and stores the
// change with the row that records it in one batch. Nothing deletes a source: its items point at it, and a source that
// was turned down is the record that keeps it from being suggested again.
//
// Several feeds can share a name, and the scorer is told a stance once per name. So every feed of a name carries the
// same stance: setting one sets them all, and a feed that takes a name takes that name's stance.

/** How many names are offered in place of one that no source has. */
const NEAR_NAMES = 10;

type Row = typeof schema.source.$inferSelect;
/** What an operation may set on a source. */
type Columns = Partial<
    Pick<
        Row,
        | 'name'
        | 'feedUrl'
        | 'kind'
        | 'cadence'
        | 'active'
        | 'inactiveReason'
        | 'stance'
        | 'stanceNote'
        | 'applePodcastsId'
        | 'feedEtag'
        | 'feedLastModified'
        | 'feedParser'
    >
>;

/** A source's settings without its id, as a change records each side of itself. */
function fieldsOf(row: Row): Omit<Source, 'id'> {
    return {
        name: row.name,
        feedUrl: row.feedUrl,
        kind: row.kind,
        cadence: row.cadence,
        active: row.active,
        inactiveReason: row.inactiveReason,
        stance: row.stance,
        stanceNote: row.stanceNote,
        applePodcastsId: row.applePodcastsId,
    };
}

/** The settings of a row, as `GET /api/settings` answers a source. */
function sourceOf(row: Row): Source {
    return { id: row.id, ...fieldsOf(row) };
}

async function rowOf(database: Orm, id: number): Promise<Row> {
    const row = await database.select().from(schema.source).where(eq(schema.source.id, id)).get();
    if (row === undefined) {
        throw new Refused(404, 'No such source');
    }
    return row;
}

/** Refuses an address that does not answer with a feed the pipeline can read. A site that refuses is left alone. */
async function checkFeed(feedUrl: string, agent: string): Promise<void> {
    try {
        const fetched = await fetchFeed(feedUrl, agent);
        if (fetched.changed) {
            parseFeed(fetched.xml, new Date());
        }
    } catch (error) {
        const said = error instanceof Error ? error.message : String(error);
        throw new Refused(400, `The address did not answer with a feed: ${said}`);
    }
}

async function refuseTakenFeed(database: Orm, feedUrl: string, except?: number): Promise<void> {
    const { source } = schema;
    const taken = await database
        .select({ id: source.id })
        .from(source)
        .where(and(eq(source.feedUrl, feedUrl), except === undefined ? undefined : ne(source.id, except)))
        .get();
    if (taken !== undefined) {
        throw new Refused(409, 'Another source has that feed');
    }
}

/** The stance the feeds of `name` carry, apart from the source `except`; undefined when no other feed has the name. */
async function stanceOfName(
    database: Orm,
    name: string,
    except?: number,
): Promise<Pick<Row, 'stance' | 'stanceNote'> | undefined> {
    const { source } = schema;
    return database
        .select({ stance: source.stance, stanceNote: source.stanceNote })
        .from(source)
        .where(and(eq(source.name, name), except === undefined ? undefined : ne(source.id, except)))
        .get();
}

/**
 * Sets `columns` on the source and records it as `operation`. Answers the source as it now is.
 *
 * @param columns - What to set, worked out from the row as it is; null when the row is already so and nothing is done.
 */
async function alter(
    database: Orm,
    actor: Actor,
    id: number,
    operation: string,
    why: string | undefined,
    columns: (row: Row) => Columns | null | Promise<Columns | null>,
): Promise<Source> {
    const row = await rowOf(database, id);
    const set = await columns(row);
    if (set === null) {
        return sourceOf(row);
    }
    const { source, settingsChange } = schema;
    const changed: Row = { ...row, ...set };
    await database.batch([
        database.update(source).set(set).where(eq(source.id, id)),
        database.insert(settingsChange).values(
            changeRow(actor, {
                operation,
                subject: 'source',
                subjectId: id,
                before: fieldsOf(row),
                after: fieldsOf(changed),
                why,
            }),
        ),
    ]);
    return sourceOf(changed);
}

/**
 * Adds a source, turned off when `inactiveReason` says why it was turned down. One that is to be collected has its
 * feed asked once first, and is refused if what answers is not a feed.
 *
 * @param agent - What the pipeline calls itself to the sites it asks, from userAgent().
 */
export async function addSource(database: Orm, actor: Actor, body: AddSourceBody, agent: string): Promise<Source> {
    const { source, settingsChange } = schema;
    if (body.applePodcastsId !== undefined && body.kind !== 'listen') {
        throw new Refused(400, 'Only a podcast has an id in Apple Podcasts');
    }
    await refuseTakenFeed(database, body.feedUrl);
    if (body.inactiveReason === undefined) {
        await checkFeed(body.feedUrl, agent);
    }
    const stance = await stanceOfName(database, body.name);
    const values = {
        name: body.name,
        feedUrl: body.feedUrl,
        kind: body.kind,
        cadence: body.cadence,
        active: body.inactiveReason === undefined,
        inactiveReason: body.inactiveReason ?? null,
        stance: stance?.stance ?? 'normal',
        stanceNote: stance?.stanceNote ?? null,
        applePodcastsId: body.applePodcastsId ?? null,
    };
    const [[row]] = await database.batch([
        database.insert(source).values(values).returning(),
        database.insert(settingsChange).values({
            ...changeRow(actor, {
                operation: 'source.add',
                subject: 'source',
                subjectId: null,
                before: null,
                after: values,
                why: body.why ?? body.inactiveReason,
            }),
            subjectId: sql`(SELECT id FROM source WHERE feed_url = ${body.feedUrl})`,
        }),
    ]);
    if (row === undefined) {
        throw new Error('The new source was not stored');
    }
    return sourceOf(row);
}

/** Changes the name shown beside the source's items. A source that takes a name other feeds have takes their stance. */
export async function renameSource(
    database: Orm,
    actor: Actor,
    id: number,
    name: string,
    why?: string,
): Promise<Source> {
    return alter(database, actor, id, 'source.rename', why, async (row) =>
        row.name === name ? null : { name, ...(await stanceOfName(database, name, id)) },
    );
}

/**
 * Changes where the source's feed is, as when a feed moves. The new address is asked once if the source is collected,
 * and what the last fetch learned is forgotten, so that the next run reads the feed whole. Its items stay.
 *
 * @param agent - What the pipeline calls itself to the sites it asks, from userAgent().
 */
export async function setFeedUrl(
    database: Orm,
    actor: Actor,
    id: number,
    feedUrl: string,
    agent: string,
    why?: string,
): Promise<Source> {
    return alter(database, actor, id, 'source.set_feed_url', why, async (row) => {
        if (row.feedUrl === feedUrl) {
            return null;
        }
        await refuseTakenFeed(database, feedUrl, id);
        if (row.active) {
            await checkFeed(feedUrl, agent);
        }
        return { feedUrl, feedEtag: null, feedLastModified: null, feedParser: null };
    });
}

/** Changes how the source is taken in. Only a podcast has an Apple Podcasts id, so one that stops being one loses it. */
export async function setKind(
    database: Orm,
    actor: Actor,
    id: number,
    kind: SourceKind,
    why?: string,
): Promise<Source> {
    return alter(database, actor, id, 'source.set_kind', why, (row) =>
        row.kind === kind ? null : { kind, ...(kind === 'listen' ? {} : { applePodcastsId: null }) },
    );
}

/** Changes how often the source publishes, which sets how long its items keep their full score. */
export async function setCadence(
    database: Orm,
    actor: Actor,
    id: number,
    cadence: SourceCadence,
    why?: string,
): Promise<Source> {
    return alter(database, actor, id, 'source.set_cadence', why, (row) =>
        row.cadence === cadence ? null : { cadence },
    );
}

/**
 * Sets a podcast's id in Apple Podcasts, or clears it with null. With none, the next run looks for the show again; a
 * podcast that is not there at all is turned off with that as the reason.
 */
export async function setApplePodcastsId(
    database: Orm,
    actor: Actor,
    id: number,
    applePodcastsId: number | null,
    why?: string,
): Promise<Source> {
    const operation = applePodcastsId === null ? 'source.clear_apple_podcasts_id' : 'source.set_apple_podcasts_id';
    return alter(database, actor, id, operation, why, (row) => {
        if (applePodcastsId !== null && row.kind !== 'listen') {
            throw new Refused(400, 'Only a podcast has an id in Apple Podcasts');
        }
        return row.applePodcastsId === applePodcastsId ? null : { applePodcastsId };
    });
}

/** Turns the source off, so that it is no longer collected, and keeps why. On one already off, replaces the reason. */
export async function turnOffSource(database: Orm, actor: Actor, id: number, reason: string): Promise<Source> {
    return alter(database, actor, id, 'source.turn_off', reason, (row) =>
        !row.active && row.inactiveReason === reason ? null : { active: false, inactiveReason: reason },
    );
}

/** Turns the source back on and clears the reason it was off. */
export async function turnOnSource(database: Orm, actor: Actor, id: number, why?: string): Promise<Source> {
    return alter(database, actor, id, 'source.turn_on', why, (row) =>
        row.active ? null : { active: true, inactiveReason: null },
    );
}

/** The feeds of a name, however it is capitalised. Refuses a name with none, saying which names hold it. */
async function feedsNamed(database: Orm, name: string): Promise<Row[]> {
    const { source } = schema;
    const asked = name.toLowerCase();
    const feeds = await database
        .select()
        .from(source)
        .where(sql`lower(${source.name}) = ${asked}`)
        .all();
    if (feeds.length > 0) {
        return feeds;
    }
    const near = await database
        .selectDistinct({ name: source.name })
        .from(source)
        .where(sql`instr(lower(${source.name}), ${asked}) > 0`)
        .orderBy(source.name)
        .limit(NEAR_NAMES)
        .all();
    const hint = near.length === 0 ? '' : `. Did you mean: ${near.map((row) => row.name).join('; ')}?`;
    throw new Refused(404, `No source is called that${hint}`);
}

/**
 * Follows the source of a name or stops following it, by name because that is how a person says it. Stopping covers
 * every feed of the name. Following again does too, except that when several are off it has to be told which, since
 * each may be off for a reason of its own. A feed that is already so is left as it is, its reason included.
 *
 * @param feedUrl - The one feed meant, when the name has several.
 * @returns The feeds of the name that it was about, as they now are.
 */
export async function setFollowing(
    database: Orm,
    actor: Actor,
    wanted: { name: string; following: boolean; why: string; feedUrl?: string | undefined },
): Promise<Source[]> {
    const { name, following, why, feedUrl } = wanted;
    const named = await feedsNamed(database, name);
    const feeds = feedUrl === undefined ? named : named.filter((feed) => feed.feedUrl === feedUrl);
    if (feeds.length === 0) {
        throw new Refused(404, 'That source has no such feed');
    }
    const changing = feeds.filter((feed) => feed.active !== following);
    if (following && changing.length > 1) {
        const choices = changing.map((feed) => `${feed.feedUrl} (off: ${feed.inactiveReason ?? 'no reason given'})`);
        throw new Refused(409, `Several feeds of that source are off. Say which feed: ${choices.join('; ')}`);
    }
    for (const { id } of changing) {
        await (following ? turnOnSource(database, actor, id, why) : turnOffSource(database, actor, id, why));
    }
    const ids = feeds.map(({ id }) => id);
    const { source } = schema;
    const now = await database.select().from(source).where(inArray(source.id, ids)).all();
    return now.map((row) => sourceOf(row));
}

/**
 * Sets the stance of the source and of every other feed of its name, each recorded as a change. `normal` clears the
 * note with it.
 */
export async function setStance(
    database: Orm,
    actor: Actor,
    id: number,
    stance: Row['stance'],
    stanceNote: string | null,
    why?: string,
): Promise<Source> {
    const { source, settingsChange } = schema;
    const row = await rowOf(database, id);
    const set = { stance, stanceNote: stance === 'normal' ? null : stanceNote };
    const named = await database.select().from(source).where(eq(source.name, row.name)).all();
    const changed = named.filter((feed) => feed.stance !== set.stance || feed.stanceNote !== set.stanceNote);
    const operation = stance === 'normal' ? 'source.clear_stance' : 'source.set_stance';
    const [first, ...rest]: BatchItem<'sqlite'>[] = [
        database.update(source).set(set).where(eq(source.name, row.name)),
        ...changed.map((feed) =>
            database.insert(settingsChange).values(
                changeRow(actor, {
                    operation,
                    subject: 'source',
                    subjectId: feed.id,
                    before: fieldsOf(feed),
                    after: fieldsOf({ ...feed, ...set }),
                    why,
                }),
            ),
        ),
    ];
    if (changed.length > 0 && first !== undefined) {
        await database.batch([first, ...rest]);
    }
    return sourceOf({ ...row, ...set });
}
