import {
    type AddSourceBody,
    type Source,
    type SourceCadence,
    type SourceKind,
    privateBecause,
    titleOf,
} from '@news/shared';
import { desc, eq, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { type FeedStory, storiesIn } from '../pipeline/feed';
import { fetchFeed } from '../pipeline/fetch';
import { settle } from '../pipeline/retries';
import { relink } from '../pipeline/store';
import { type Actor, type UserActor, Refused } from './changes';
import { feedsKnownTo, standingOn } from './feeds';
import { type Snapshot, readSnapshot } from './read';
import { type Decided, type Write, changeSettings, unchanged } from './save';

// The operations on a source. Each does one thing, refuses what would break a rule by throwing Refused, and is
// stored by changeSettings(). Nothing deletes a source: its items point at it, and a source that
// was turned down is the record that keeps it from being suggested again.
//
// A feed's name, section, kind, cadence, Apple Podcasts id, description and address are everyone's, and any user may change them.
// Whether a user follows it, why not, and its priority for them are theirs alone.
//
// A source is one feed, and its id is what tells it from the rest. Its title, the publication's name and the section where it has
// one, is what people call it, so one that another source of its kind has is refused (refuseTaken()).

/** The reason kept for a source stopped with a button, which asks for none. An AI that reads it can ask. */
export const UNFOLLOWED = 'Unfollowed on the site, without saying why';

/** What is true of a feed for everyone, apart from its address, which moveSource() alone changes. */
type Shared = Partial<Pick<Source, 'name' | 'section' | 'kind' | 'cadence' | 'applePodcastsId' | 'description'>>;
/** What a user says of a feed for themselves. */
type Own = Pick<Source, 'active' | 'inactiveReason' | 'priority'>;

/** A source's settings without its id, as a change to the user's side of it records each side of itself. */
function fieldsOf(source: Source): Omit<Source, 'id'> {
    const { active, inactiveReason, priority } = source;
    return { ...sharedOf(source), active, inactiveReason, priority };
}

/** The part of a source that is everyone's, as a change to it records each side of itself. */
function sharedOf({
    name,
    section,
    feedUrl,
    kind,
    cadence,
    applePodcastsId,
    description,
}: Source): Omit<Source, 'id' | keyof Own> {
    return { name, section, feedUrl, kind, cadence, applePodcastsId, description };
}

/** The source as the settings have it, or a refusal when there is none. */
function feedIn({ settings }: Snapshot, id: number): Source {
    const feed = settings.sources.find((each) => each.id === id);
    if (feed === undefined) {
        throw new Refused(404, 'No such source');
    }
    return feed;
}

/** Refuses the address of a private feed, since every user is shown it. */
export function refusePrivate(feedUrl: string): void {
    const because = privateBecause(feedUrl);
    if (because !== null) {
        throw new Refused(
            400,
            `That feed looks private: its address ${because}. Every user can see the address of every source, so only public feeds are kept. Use the public address, if there is one`,
        );
    }
}

/**
 * The stories of the feed at an address. Refuses one that does not answer with a feed the pipeline can read. A site that
 * refuses is left alone.
 */
async function storiesAt(feedUrl: string, agent: string): Promise<FeedStory[]> {
    try {
        const fetched = await fetchFeed(feedUrl, agent);
        return fetched.changed ? storiesIn(fetched.xml) : [];
    } catch (error) {
        const said = error instanceof Error ? error.message : String(error);
        throw new Refused(400, `The address did not answer with a feed: ${said}`);
    }
}

/**
 * Refuses to call the feed `id` what another of its kind is called, in any capitals, since people tell sources by their
 * titles. It goes by the sources the user may know of: one that only others turned down may share the title, or the refusal would
 * tell of it. So two can, should that one be followed again, and nothing but a person may rely on titles to tell them apart.
 */
function refuseTaken({ settings }: Snapshot, called: Pick<Source, 'id' | 'name' | 'section' | 'kind'>): void {
    const title = titleOf(called).toLowerCase();
    const other = settings.sources.find(
        (feed) => feed.id !== called.id && feed.kind === called.kind && titleOf(feed).toLowerCase() === title,
    );
    if (other !== undefined) {
        throw new Refused(
            409,
            `There is already a source called ${titleOf(other)}, at ${other.feedUrl}. If that feed has moved, change its address. If this is another part of the publication, say which as its section`,
        );
    }
}

/**
 * Sets columns of the feed, for everyone, and records it as `operation`. Answers the source as it now is.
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
    const { source } = schema;
    return changeSettings(database, actor, (snapshot, write) => {
        const feed = feedIn(snapshot, id);
        const set = columns(feed);
        if (set === null) {
            return unchanged(feed);
        }
        const changed = { ...feed, ...set };
        if (titleOf(changed) !== titleOf(feed) || changed.kind !== feed.kind) {
            refuseTaken(snapshot, changed);
        }
        return {
            changes: [
                {
                    operation,
                    subject: 'source',
                    subjectId: id,
                    before: sharedOf(feed),
                    after: sharedOf(changed),
                    why,
                },
            ],
            statements: [write.update(source).set(set).where(eq(source.id, id))],
            answer: changed,
        };
    });
}

/** The decision to make `own` what the user says of `feed`, recorded as `operation`. */
function say(
    write: Write,
    { username }: UserActor,
    feed: Source,
    operation: string,
    why: string | undefined,
    own: Partial<Own>,
): Decided<Source> {
    const { follow } = schema;
    const changed = { ...feed, ...own };
    const { active, inactiveReason, priority } = changed;
    const set = { active, inactiveReason, priority };
    return {
        changes: [
            {
                operation,
                subject: 'source',
                subjectId: feed.id,
                before: fieldsOf(feed),
                after: fieldsOf(changed),
                why,
            },
        ],
        statements: [
            write
                .insert(follow)
                .values({ username, sourceId: feed.id, ...set })
                .onConflictDoUpdate({
                    target: [follow.username, follow.sourceId],
                    set: { ...set, updatedAt: schema.NOW },
                }),
        ],
        answer: changed,
    };
}

/** The decision to have the user stop following the feed, or turn it down. */
function stop(write: Write, actor: UserActor, feed: Source, reason: string): Decided<Source> {
    return !feed.active && feed.inactiveReason === reason
        ? unchanged(feed)
        : say(write, actor, feed, 'source.turn_off', reason, { active: false, inactiveReason: reason });
}

/** The decision to have the user follow the feed, with the priority they gave it before, if any. */
function start(write: Write, actor: UserActor, feed: Source, why: string | undefined): Decided<Source> {
    return feed.active
        ? unchanged(feed)
        : say(write, actor, feed, 'source.turn_on', why, { active: true, inactiveReason: null });
}

/**
 * Adds a source, which the user then follows; with `inactiveReason`, one they turned down, which they do not. One
 * to follow has its feed asked once first, and is refused if what answers is not a feed. A private feed is refused
 * either way.
 *
 * A feed that another user follows is followed or turned down as it is: its name, section, kind, cadence and description stay what they
 * are.
 * One the user has already followed or turned down is refused. One that is there only because others stopped it or
 * turned it down is added as if it were new, details and all, so that nothing says they did.
 *
 * @param agent - What the pipeline calls itself to the sites it asks, from userAgent().
 */
export async function addSource(database: Orm, actor: UserActor, body: AddSourceBody, agent: string): Promise<Source> {
    const { source } = schema;
    const { feedUrl, inactiveReason } = body;
    refuseUnfit(body);
    // Asked before the settings are read to be changed, since a site can take seconds to answer.
    if (
        inactiveReason === undefined &&
        (await feedsKnownTo(database, actor.username, eq(source.feedUrl, feedUrl))).length === 0
    ) {
        await storiesAt(feedUrl, agent);
    }
    return changeSettings(database, actor, (snapshot, write) => {
        const known = snapshot.settings.sources.find((feed) => feed.feedUrl === feedUrl);
        if (known !== undefined) {
            if (snapshot.said.has(known.id)) {
                throw new Refused(409, `You already have that feed, as ${titleOf(known)} (${standingText(known)})`);
            }
            return inactiveReason === undefined
                ? start(write, actor, known, body.why)
                : stop(write, actor, known, inactiveReason);
        }
        const id = snapshot.lastIds.source + 1;
        refuseTaken(snapshot, { id, name: body.name, section: body.section ?? null, kind: body.kind });
        return add(write, actor, body, snapshot, id);
    });
}

/**
 * Adds many sources at once, which the user then follows, as an import does: all of them or none. Each is followed or added as
 * addSource() would, but one the user has already followed or turned down stays as they have it.
 *
 * Their feeds are not asked again, since findSources() has just read each, and the run that follows asks them anyway.
 * One that turns out to be no feed is told of as any source in trouble is. Nor are their titles looked at, since a title that
 * was taken was told apart there, and one taken since is no reason to refuse all the rest.
 */
export async function addSources(database: Orm, actor: UserActor, bodies: readonly AddSourceBody[]): Promise<Source[]> {
    for (const body of bodies) {
        refuseUnfit(body);
    }
    const wanted = [...new Map(bodies.map((body) => [body.feedUrl, body])).values()];
    return changeSettings(database, actor, (snapshot, write) => {
        const byAddress = new Map(snapshot.settings.sources.map((feed) => [feed.feedUrl, feed]));
        const decided = wanted.map((body, index) => {
            const known = byAddress.get(body.feedUrl);
            if (known === undefined) {
                // A feed that is hidden keeps its own id, which leaves a gap here.
                return add(write, actor, body, snapshot, snapshot.lastIds.source + 1 + index);
            }
            return snapshot.said.has(known.id) ? unchanged(known) : start(write, actor, known, body.why);
        });
        return {
            changes: decided.flatMap(({ changes }) => changes),
            statements: decided.flatMap(({ statements }) => statements),
            answer: decided.map(({ answer }) => answer),
        };
    });
}

/** Refuses a source that cannot be: a private feed, or an id in Apple Podcasts on what is no podcast. */
function refuseUnfit({ feedUrl, kind, applePodcastsId }: AddSourceBody): void {
    if (applePodcastsId !== undefined && kind !== 'listen') {
        throw new Refused(400, 'Only a podcast has an id in Apple Podcasts');
    }
    refusePrivate(feedUrl);
}

/**
 * The decision to add a feed that the user knows nothing of, which may be there only because others stopped it or turned
 * it down.
 *
 * @param id - What a feed that is not there is given.
 */
function add(
    write: Write,
    { username }: UserActor,
    body: AddSourceBody,
    snapshot: Snapshot,
    id: number,
): Decided<Source> {
    const { follow, source } = schema;
    const { name, section = null, feedUrl, kind, cadence, inactiveReason } = body;
    const hidden = snapshot.hidden.find((feed) => feed.feedUrl === feedUrl);
    const added: Source = {
        id: hidden?.id ?? id,
        name,
        section,
        feedUrl,
        kind,
        cadence,
        applePodcastsId: body.applePodcastsId ?? null,
        description: body.description ?? null,
        active: inactiveReason === undefined,
        inactiveReason: inactiveReason ?? null,
        priority: 'normal',
    };
    const { active, priority } = added;
    const own = { active, inactiveReason: added.inactiveReason, priority };
    return {
        changes: [
            {
                operation: 'source.add',
                subject: 'source',
                subjectId: added.id,
                before: null,
                after: fieldsOf(added),
                why: body.why ?? inactiveReason,
            },
        ],
        statements: [
            hidden === undefined
                ? write.insert(source).values({ id: added.id, ...sharedOf(added) })
                : write.update(source).set(sharedOf(added)).where(eq(source.id, hidden.id)),
            write.insert(follow).values({ username, sourceId: added.id, ...own }),
        ],
        answer: added,
    };
}

/** Changes the publication and section the source is called by, for everyone. Its priority changes for nobody. */
export async function renameSource(
    database: Orm,
    actor: Actor,
    id: number,
    called: { name: string; section?: string | undefined },
    why?: string,
): Promise<Source> {
    const { name, section = null } = called;
    return alterFeed(database, actor, id, 'source.rename', why, (feed) =>
        feed.name === name && feed.section === section ? null : { name, section },
    );
}

/** How many of a source's latest stories are looked for in the feed at its new address. */
const STORIES_COMPARED = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Changes the address of a source whose feed has moved, for everyone, so that its followers, its priorities and its stories
 * stay with it. Refuses an address whose feed does not carry stories the source has brought, since a wrong one would change what
 * everybody follows.
 *
 * Those stories get the links the feed has for them now. A site or a podcast that moved often has new ones, by which each
 * would come in again.
 *
 * @param agent - What the pipeline calls itself to the sites it asks, from userAgent().
 */
export async function moveSource(
    database: Orm,
    actor: UserActor,
    id: number,
    feedUrl: string,
    agent: string,
    why?: string,
): Promise<Source> {
    const { source } = schema;
    refusePrivate(feedUrl);
    const before = movable(await readSnapshot(database, actor.username), id, feedUrl);
    if (before.feedUrl === feedUrl) {
        return before;
    }
    const carried = await carriedBy(database, id, await storiesAt(feedUrl, agent));
    if (carried === null) {
        throw new Refused(
            409,
            `The feed at that address does not have the stories ${titleOf(before)} has brought, so it cannot be told to be the same one. If it is, it can be added as a new source`,
        );
    }
    const moved = await changeSettings(database, actor, (snapshot, write) => {
        const feed = movable(snapshot, id, feedUrl);
        const changed = { ...feed, feedUrl };
        // A feed that only others turned down gives up the address, and the user is not told. With its id after a #, which no
        // site is sent, it is still the one they turned down.
        const hidden = snapshot.hidden.find((each) => each.feedUrl === feedUrl);
        return {
            changes: [
                {
                    operation: 'source.move',
                    subject: 'source',
                    subjectId: id,
                    before: sharedOf(feed),
                    after: sharedOf(changed),
                    why,
                },
            ],
            statements: [
                ...(hidden === undefined
                    ? []
                    : [
                          write
                              .update(source)
                              .set({ feedUrl: `${feedUrl}#${String(hidden.id)}` })
                              .where(eq(source.id, hidden.id)),
                      ]),
                write
                    .update(source)
                    // What the old address said of its copy is nothing to the new one, so the next run asks for it whole.
                    .set({ feedUrl, feedEtag: null, feedLastModified: null, feedParser: null })
                    .where(eq(source.id, id)),
            ],
            alongside: carried.length === 0 ? [] : [relink(database, carried)],
            answer: changed,
        };
    });
    await settle(database, id, 'feed');
    return moved;
}

/** The source, or a refusal when another that the user knows of is at the address it is to have. */
function movable(snapshot: Snapshot, id: number, feedUrl: string): Source {
    const feed = feedIn(snapshot, id);
    const there = snapshot.settings.sources.find((each) => each.id !== id && each.feedUrl === feedUrl);
    if (there !== undefined) {
        throw new Refused(
            409,
            `There is already a source at that address: ${titleOf(there)} (${standingText(there)}). Follow that one, and stop following this`,
        );
    }
    return feed;
}

/**
 * Those of the source's stories that a feed carries under another link, each with that link; null when the feed does not carry
 * enough of them to be the same one: two, or the only one there is. A story is known by its link or, since a move can
 * change that, by its title and day. A day more or less is the same, as the feed may tell it in another time zone.
 *
 * So another section of the publication that shares two would pass. Asking for most of them was tried: it took far more code, and refused a source whose
 * stories had once come from several feeds.
 */
async function carriedBy(
    database: Orm,
    sourceId: number,
    stories: readonly FeedStory[],
): Promise<{ id: string; link: string }[] | null> {
    const { item, itemAlsoIn } = schema;
    const stored = await database
        .select({ id: item.id, title: item.title, link: item.link, publishedOn: item.publishedOn })
        .from(item)
        .where(
            or(
                eq(item.sourceId, sourceId),
                sql`EXISTS (
                    SELECT 1 FROM ${itemAlsoIn}
                    WHERE ${itemAlsoIn.itemId} = ${item.id} AND ${itemAlsoIn.sourceId} = ${sourceId}
                )`,
            ),
        )
        .orderBy(desc(item.publishedOn), item.id)
        .limit(STORIES_COMPARED)
        .all();
    const links = new Set(stories.map(({ link }) => link));
    const same = stored.filter(({ link }) => links.has(link));
    const left = new Map(stored.filter(({ link }) => !links.has(link)).map((each) => [each.id, each]));
    const known = new Set(same.map(({ link }) => link));
    const changed: { id: string; link: string }[] = [];
    for (const { title, link, publishedOn } of stories) {
        const one = left
            .values()
            .find(
                (each) =>
                    each.title === title && Math.abs(Date.parse(each.publishedOn) - Date.parse(publishedOn)) <= DAY_MS,
            );
        if (one !== undefined && !known.has(link)) {
            known.add(link);
            left.delete(one.id);
            changed.push({ id: one.id, link });
        }
    }
    const count = same.length + changed.length;
    return count === 0 || count < Math.min(2, stored.length) ? null : changed;
}

/** Says what a source is, for everyone. */
export async function describeSource(
    database: Orm,
    actor: Actor,
    id: number,
    description: string,
    why?: string,
): Promise<Source> {
    return alterFeed(database, actor, id, 'source.describe', why, (feed) =>
        feed.description === description ? null : { description },
    );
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
 * Gives a podcast the id of the show the pipeline found for it in Apple Podcasts, and answers whether it did. Apple
 * takes a while to ask, so an id that someone set meanwhile stands, and one that is no longer a podcast is given none.
 */
export async function foundApplePodcastsId(database: Orm, id: number, applePodcastsId: number): Promise<boolean> {
    let isGiven = false;
    await alterFeed(
        database,
        { username: null, via: 'pipeline' },
        id,
        'source.set_apple_podcasts_id',
        undefined,
        (feed) => {
            isGiven = feed.kind === 'listen' && feed.applePodcastsId === null;
            return isGiven ? { applePodcastsId } : null;
        },
    );
    return isGiven;
}

/**
 * Has the user stop following the source, or turn it down, and keeps why. On one they do not follow, replaces the
 * reason. Once nobody follows it, it is no longer collected.
 */
export async function turnOffSource(database: Orm, actor: UserActor, id: number, reason: string): Promise<Source> {
    return changeSettings(database, actor, (snapshot, write) => stop(write, actor, feedIn(snapshot, id), reason));
}

/**
 * Has the user follow a source or stop following it. One that is already so is left as it is, its reason included; stopping one the
 * user has said nothing of turns it down.
 *
 * @param why - Why; a button asks for no reason, and the one kept for a source it stops says so.
 */
export async function setFollowing(
    database: Orm,
    actor: UserActor,
    id: number,
    following: boolean,
    why?: string,
): Promise<Source> {
    return changeSettings(database, actor, (snapshot, write) => {
        const feed = feedIn(snapshot, id);
        if (following) {
            return start(write, actor, feed, why);
        }
        return standingOn(feed) === 'stopped' ? unchanged(feed) : stop(write, actor, feed, why ?? UNFOLLOWED);
    });
}

/** Where the user stands on the feed, with the reason they gave for stopping it. */
export function standingText(feed: Source): string {
    const standing = standingOn(feed);
    return standing === 'stopped' ? `${standing}: ${String(feed.inactiveReason)}` : standing;
}

/** Sets the priority of a source for the user, who has to follow it. They keep it should they stop. */
export async function setPriority(
    database: Orm,
    actor: UserActor,
    id: number,
    priority: Source['priority'],
    why?: string,
): Promise<Source> {
    return changeSettings(database, actor, (snapshot, write) => {
        const feed = feedIn(snapshot, id);
        if (!feed.active) {
            throw new Refused(409, 'The user does not follow that source, and a priority is for one they follow');
        }
        const operation = priority === 'normal' ? 'source.clear_priority' : 'source.set_priority';
        return feed.priority === priority ? unchanged(feed) : say(write, actor, feed, operation, why, { priority });
    });
}
