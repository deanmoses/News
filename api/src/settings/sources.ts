import type { AddSourceBody, Source, SourceCadence, SourceKind } from '@news/shared';
import { and, asc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { type Orm, schema } from '../db';
import { parseFeed } from '../pipeline/feed';
import { fetchFeed } from '../pipeline/fetch';
import { type Actor, type ReaderActor, Refused, changeRow } from './changes';
import { feedsOf, standingOn } from './feeds';

// The operations on a source. Each does one thing, refuses what would break a rule by throwing Refused, and stores the
// change with the row that records it in one batch. Nothing deletes a source: its items point at it, and a source that
// was turned down is the record that keeps it from being suggested again.
//
// A feed's name, kind, cadence and Apple Podcasts id are everyone's, and any reader may change them. Its address is
// nobody's to change: a feed that has moved is added as a new one. Whether a reader follows it, why not, and their
// stance on it are theirs alone.
//
// Several feeds can share a name, and the scorer is told a stance once per name. So setting a stance sets it on each of
// the reader's feeds of that name, and one they come to follow takes it. Each feed keeps its own, though, so a feed
// that someone renames keeps the stance its readers gave it.

/** How many names are offered in place of one that no source has. */
const NEAR_NAMES = 10;

/** What is true of a feed for everyone, apart from its address, which never changes. */
type Shared = Partial<Pick<Source, 'name' | 'kind' | 'cadence' | 'applePodcastsId'>>;
/** What a reader says of a feed for themselves. */
type Own = Pick<Source, 'active' | 'inactiveReason' | 'stance' | 'stanceNote'>;

/** A source's settings without its id, as a change to the reader's side of it records each side of itself. */
function fieldsOf(source: Source): Omit<Source, 'id'> {
    const { active, inactiveReason, stance, stanceNote } = source;
    return { ...sharedOf(source), active, inactiveReason, stance, stanceNote };
}

/** The part of a source that is everyone's, as a change to it records each side of itself. */
function sharedOf({ name, feedUrl, kind, cadence, applePodcastsId }: Source): Omit<Source, 'id' | keyof Own> {
    return { name, feedUrl, kind, cadence, applePodcastsId };
}

/** The source as the actor has it, or a refusal when there is none. */
async function feedOf(database: Orm, actor: Actor, id: number): Promise<Source> {
    const [feed] = await feedsOf(database, actor.reader, eq(schema.source.id, id));
    if (feed === undefined) {
        throw new Refused(404, 'No such source');
    }
    return feed;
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

/** The stance the reader's feeds of `name` carry, or `normal` when they have said none. */
async function stanceOfName(
    database: Orm,
    reader: string,
    name: string,
): Promise<Pick<Source, 'stance' | 'stanceNote'>> {
    const { follow, source } = schema;
    const said = await database
        .select({ stance: follow.stance, stanceNote: follow.stanceNote })
        .from(follow)
        .innerJoin(source, eq(source.id, follow.sourceId))
        .where(and(eq(follow.username, reader), eq(source.name, name), ne(follow.stance, 'normal')))
        .orderBy(asc(source.id))
        .get();
    return said ?? { stance: 'normal', stanceNote: null };
}

/**
 * Sets `columns` on the feed, for everyone, and records it as `operation`. Answers the source as it now is.
 *
 * @param columns - What to set, worked out from the feed as it is; null when it is already so and nothing is done.
 */
async function alterFeed(
    database: Orm,
    actor: Actor,
    id: number,
    operation: string,
    why: string | undefined,
    columns: (feed: Source) => Shared | null,
): Promise<Source> {
    const feed = await feedOf(database, actor, id);
    const set = columns(feed);
    if (set === null) {
        return feed;
    }
    const { source, settingsChange } = schema;
    const changed = { ...feed, ...set };
    await database.batch([
        database.update(source).set(set).where(eq(source.id, id)),
        database.insert(settingsChange).values(
            changeRow(actor, {
                operation,
                subject: 'source',
                subjectId: id,
                before: sharedOf(feed),
                after: sharedOf(changed),
                why,
            }),
        ),
    ]);
    return changed;
}

/** The statements that make `own` what the reader says of `feed`, and record it as `operation`. */
function say(
    database: Orm,
    actor: ReaderActor,
    feed: Source,
    operation: string,
    why: string | undefined,
    own: Partial<Own>,
): [BatchItem<'sqlite'>, BatchItem<'sqlite'>] {
    const { follow, settingsChange } = schema;
    const changed = { ...feed, ...own };
    const { active, inactiveReason, stance, stanceNote } = changed;
    const set = { active, inactiveReason, stance, stanceNote };
    return [
        database
            .insert(follow)
            .values({ username: actor.reader, sourceId: feed.id, ...set })
            .onConflictDoUpdate({ target: [follow.username, follow.sourceId], set: { ...set, updatedAt: schema.NOW } }),
        database.insert(settingsChange).values(
            changeRow(actor, {
                operation,
                subject: 'source',
                subjectId: feed.id,
                before: fieldsOf(feed),
                after: fieldsOf(changed),
                why,
            }),
        ),
    ];
}

/**
 * Adds a source, which the reader then follows; with `inactiveReason`, one they turned down, which they do not. One
 * to follow has its feed asked once first, and is refused if what answers is not a feed.
 *
 * A feed that is already there, because another reader added it, is followed or turned down as it is: its name, kind
 * and cadence stay what they are. One the reader has already followed or turned down is refused.
 *
 * @param agent - What the pipeline calls itself to the sites it asks, from userAgent().
 */
export async function addSource(
    database: Orm,
    actor: ReaderActor,
    body: AddSourceBody,
    agent: string,
): Promise<Source> {
    const { follow, source, settingsChange } = schema;
    if (body.applePodcastsId !== undefined && body.kind !== 'listen') {
        throw new Refused(400, 'Only a podcast has an id in Apple Podcasts');
    }
    const { inactiveReason } = body;
    const [known] = await feedsOf(database, actor.reader, eq(source.feedUrl, body.feedUrl));
    if (known !== undefined) {
        const own = and(eq(follow.username, actor.reader), eq(follow.sourceId, known.id));
        if ((await database.select().from(follow).where(own).get()) !== undefined) {
            throw new Refused(409, `You already have that feed, as ${known.name} (${standingText(known)})`);
        }
        return inactiveReason === undefined
            ? turnOnSource(database, actor, known.id, body.why)
            : turnOffSource(database, actor, known.id, inactiveReason);
    }
    if (inactiveReason === undefined) {
        await checkFeed(body.feedUrl, agent);
    }
    const shared = {
        name: body.name,
        feedUrl: body.feedUrl,
        kind: body.kind,
        cadence: body.cadence,
        applePodcastsId: body.applePodcastsId ?? null,
    };
    const own = {
        active: inactiveReason === undefined,
        inactiveReason: inactiveReason ?? null,
        ...(await stanceOfName(database, actor.reader, body.name)),
    };
    const id = sql<number>`(SELECT id FROM source WHERE feed_url = ${body.feedUrl})`;
    const [[row]] = await database.batch([
        database.insert(source).values(shared).returning({ id: source.id }),
        database.insert(follow).values({ username: actor.reader, sourceId: id, ...own }),
        database.insert(settingsChange).values({
            ...changeRow(actor, {
                operation: 'source.add',
                subject: 'source',
                subjectId: null,
                before: null,
                after: { ...shared, ...own },
                why: body.why ?? inactiveReason,
            }),
            subjectId: id,
        }),
    ]);
    if (row === undefined) {
        throw new Error('The new source was not stored');
    }
    return { id: row.id, ...shared, ...own };
}

/** Changes the name shown beside the source's items, for everyone. Nobody's stance on it changes. */
export async function renameSource(
    database: Orm,
    actor: Actor,
    id: number,
    name: string,
    why?: string,
): Promise<Source> {
    return alterFeed(database, actor, id, 'source.rename', why, (feed) => (feed.name === name ? null : { name }));
}

/** Changes how the source is taken in. Only a podcast has an Apple Podcasts id, so one that stops being one loses it. */
export async function setKind(
    database: Orm,
    actor: Actor,
    id: number,
    kind: SourceKind,
    why?: string,
): Promise<Source> {
    return alterFeed(database, actor, id, 'source.set_kind', why, (row) =>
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
    return alterFeed(database, actor, id, 'source.set_cadence', why, (row) =>
        row.cadence === cadence ? null : { cadence },
    );
}

/**
 * Sets a podcast's id in Apple Podcasts, or clears it with null. With none, the next run looks for the show again; a
 * podcast that is not there at all is for its followers to turn off, with that as the reason.
 */
export async function setApplePodcastsId(
    database: Orm,
    actor: Actor,
    id: number,
    applePodcastsId: number | null,
    why?: string,
): Promise<Source> {
    const operation = applePodcastsId === null ? 'source.clear_apple_podcasts_id' : 'source.set_apple_podcasts_id';
    return alterFeed(database, actor, id, operation, why, (row) => {
        if (applePodcastsId !== null && row.kind !== 'listen') {
            throw new Refused(400, 'Only a podcast has an id in Apple Podcasts');
        }
        return row.applePodcastsId === applePodcastsId ? null : { applePodcastsId };
    });
}

/**
 * Has the reader stop following the source, or turn it down, and keeps why. On one they do not follow, replaces the
 * reason. Once nobody follows it, it is no longer collected.
 */
export async function turnOffSource(database: Orm, actor: ReaderActor, id: number, reason: string): Promise<Source> {
    const feed = await feedOf(database, actor, id);
    if (!feed.active && feed.inactiveReason === reason) {
        return feed;
    }
    const own = { active: false, inactiveReason: reason };
    await database.batch(say(database, actor, feed, 'source.turn_off', reason, own));
    return { ...feed, ...own };
}

/**
 * Has the reader follow the source, and clears the reason they did not. It takes the stance they gave the other feeds
 * of its name, unless they gave it one.
 */
export async function turnOnSource(database: Orm, actor: ReaderActor, id: number, why?: string): Promise<Source> {
    const feed = await feedOf(database, actor, id);
    if (feed.active) {
        return feed;
    }
    const own = {
        active: true,
        inactiveReason: null,
        ...(feed.stance === 'normal' ? await stanceOfName(database, actor.reader, feed.name) : {}),
    };
    await database.batch(say(database, actor, feed, 'source.turn_on', why, own));
    return { ...feed, ...own };
}

/**
 * The feeds of a name, however it is capitalised, as the reader has them. Refuses a name with none, saying which names
 * hold it.
 */
async function feedsNamed(database: Orm, reader: string, name: string): Promise<Source[]> {
    const { source } = schema;
    const asked = name.toLowerCase();
    const feeds = await feedsOf(database, reader, sql`lower(${source.name}) = ${asked}`);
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
 * Has the reader follow one feed or stop following it, by its source's name because that is how a person says it. When
 * several feeds share the name, as a magazine's sections do, it has to be told which: each is followed for itself, and
 * only shown and ranked as one source. A feed that is already so is left as it is, its reason included; stopping one the
 * reader has said nothing of turns it down.
 *
 * @param feedUrl - The feed meant, when the name has several.
 */
export async function setFollowing(
    database: Orm,
    actor: ReaderActor,
    wanted: { name: string; following: boolean; why: string; feedUrl?: string | undefined },
): Promise<Source> {
    const { name, following, why, feedUrl } = wanted;
    const named = await feedsNamed(database, actor.reader, name);
    const [feed, another] = feedUrl === undefined ? named : named.filter((row) => row.feedUrl === feedUrl);
    if (feed === undefined || another !== undefined) {
        const choices = named.map((row) => `${row.feedUrl} (${standingText(row)})`).join('; ');
        throw feed === undefined
            ? new Refused(404, `That source has no such feed. It has: ${choices}`)
            : new Refused(409, `That source has several feeds. Say which one: ${choices}`);
    }
    if (standingOn(feed) === (following ? 'followed' : 'stopped')) {
        return feed;
    }
    return following ? turnOnSource(database, actor, feed.id, why) : turnOffSource(database, actor, feed.id, why);
}

/** Where the reader stands on the feed, with the reason they gave for stopping it. */
function standingText(feed: Source): string {
    const standing = standingOn(feed);
    return standing === 'stopped' ? `${standing}: ${String(feed.inactiveReason)}` : standing;
}

/**
 * Sets the reader's stance on the source and on every other feed of its name that they follow or have turned down,
 * each recorded as a change. `normal` clears the note with it.
 */
export async function setStance(
    database: Orm,
    actor: ReaderActor,
    id: number,
    stance: Source['stance'],
    stanceNote: string | null,
    why?: string,
): Promise<Source> {
    const { follow, source } = schema;
    const feed = await feedOf(database, actor, id);
    const set = { stance, stanceNote: stance === 'normal' ? null : stanceNote };
    const theirs = database.select({ id: follow.sourceId }).from(follow).where(eq(follow.username, actor.reader));
    const named = await feedsOf(
        database,
        actor.reader,
        and(eq(source.name, feed.name), or(eq(source.id, id), inArray(source.id, theirs))),
    );
    const operation = stance === 'normal' ? 'source.clear_stance' : 'source.set_stance';
    const [first, ...rest] = named
        .filter((other) => other.stance !== set.stance || other.stanceNote !== set.stanceNote)
        .flatMap((other) => say(database, actor, other, operation, why, set));
    if (first !== undefined) {
        await database.batch([first, ...rest]);
    }
    return { ...feed, ...set };
}

/**
 * Sets the reader's stance on a source by its name, because that is how a person says it, on each of the feeds they
 * have of it at once. `why` is the note kept with the stance as well as the reason for the change; `normal` keeps no
 * note. Refuses a source they follow no feed of. Answers the feeds of it that they follow.
 */
export async function setStanceByName(
    database: Orm,
    actor: ReaderActor,
    wanted: { name: string; stance: Source['stance']; why: string },
): Promise<Source[]> {
    const { name, stance, why } = wanted;
    const followed = (await feedsNamed(database, actor.reader, name)).filter(({ active }) => active);
    if (followed.length === 0) {
        throw new Refused(409, 'The reader does not follow that source, and a stance is for one they follow');
    }
    // setStance() reaches every feed of one exact name, so one of each is enough, however the names are capitalised.
    const oneOfEach = new Map(followed.map((feed) => [feed.name, feed.id]));
    await Promise.all([...oneOfEach.values()].map(async (id) => setStance(database, actor, id, stance, why, why)));
    return feedsOf(
        database,
        actor.reader,
        inArray(
            schema.source.id,
            followed.map(({ id }) => id),
        ),
    );
}
