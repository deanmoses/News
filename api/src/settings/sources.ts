import {
    type AddSourceBody,
    type Source,
    type SourceCadence,
    type SourceKind,
    privateBecause,
    titleOf,
} from '@news/shared';
import { and, eq, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { parseFeed } from '../pipeline/feed';
import { fetchFeed } from '../pipeline/fetch';
import { type Actor, type UserActor, Refused } from './changes';
import { type Titled, feedsKnownTo, isSameSource, standingOn } from './feeds';
import type { Snapshot } from './read';
import { type Decided, type Write, changeSettings, unchanged } from './save';

// The operations on a source. Each does one thing, refuses what would break a rule by throwing Refused, and is
// stored by changeSettings(). Nothing deletes a source: its items point at it, and a source that
// was turned down is the record that keeps it from being suggested again.
//
// A feed's name, section, kind, cadence, Apple Podcasts id and description are everyone's, and any user may change them. Its address is
// nobody's to change: a feed that has moved is added as a new one. Whether a user follows it, why not, and its
// priority for them are theirs alone.
//
// A source is told by its title, the publication's name and the section where it has one, and its kind. Each section is a source of
// its own. Two feeds can share a title and kind, as one that has moved and its old address do. The scorer is told a priority once
// for them, so setting it sets it on each the user has, and one they come to follow takes it. Each feed keeps its own, though,
// so one that someone renames keeps the priority its users gave it.

/** How many names are offered in place of one that no source has. */
const NEAR_NAMES = 10;

/** What is true of a feed for everyone, apart from its address, which never changes. */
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

/** The priority the user's feeds of `source` carry, or `normal` when they have said none. */
function priorityFor({ settings }: Snapshot, source: Titled): Source['priority'] {
    return (
        settings.sources.find((feed) => isSameSource(feed, source) && feed.priority !== 'normal')?.priority ?? 'normal'
    );
}

/** What the source a feed belongs to is described as, by any of its feeds that says. */
function descriptionOf({ settings }: Snapshot, source: Titled): string | null {
    return (
        settings.sources.find((feed) => isSameSource(feed, source) && feed.description !== null)?.description ?? null
    );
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
export function stop(write: Write, actor: UserActor, feed: Source, reason: string): Decided<Source> {
    return !feed.active && feed.inactiveReason === reason
        ? unchanged(feed)
        : say(write, actor, feed, 'source.turn_off', reason, { active: false, inactiveReason: reason });
}

/** The decision to have the user follow the feed. */
export function start(
    write: Write,
    actor: UserActor,
    feed: Source,
    snapshot: Snapshot,
    why: string | undefined,
): Decided<Source> {
    return feed.active
        ? unchanged(feed)
        : say(write, actor, feed, 'source.turn_on', why, {
              active: true,
              inactiveReason: null,
              priority: feed.priority === 'normal' ? priorityFor(snapshot, feed) : feed.priority,
          });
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
        await checkFeed(feedUrl, agent);
    }
    return changeSettings(database, actor, (snapshot, write) => {
        const known = snapshot.settings.sources.find((feed) => feed.feedUrl === feedUrl);
        if (known !== undefined) {
            if (snapshot.said.has(known.id)) {
                throw new Refused(409, `You already have that feed, as ${titleOf(known)} (${standingText(known)})`);
            }
            return inactiveReason === undefined
                ? start(write, actor, known, snapshot, body.why)
                : stop(write, actor, known, inactiveReason);
        }
        return add(write, actor, body, snapshot, snapshot.lastIds.source + 1);
    });
}

/**
 * Adds many sources at once, which the user then follows, as an import does: all of them or none. Each is followed or added as
 * addSource() would, but one the user has already followed or turned down stays as they have it.
 *
 * Their feeds are not asked again, since findSources() has just read each, and the run that follows asks them anyway.
 * One that turns out to be no feed is told of as any source in trouble is.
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
            return snapshot.said.has(known.id) ? unchanged(known) : start(write, actor, known, snapshot, body.why);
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
    const titled = { name, section, kind };
    const hidden = snapshot.hidden.find((feed) => feed.feedUrl === feedUrl);
    const added: Source = {
        id: hidden?.id ?? id,
        ...titled,
        feedUrl,
        cadence,
        applePodcastsId: body.applePodcastsId ?? null,
        description: descriptionOf(snapshot, titled) ?? body.description ?? null,
        active: inactiveReason === undefined,
        inactiveReason: inactiveReason ?? null,
        priority: priorityFor(snapshot, titled),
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
 * Says what a source is, for everyone, on every feed of its title and kind. `name` is its title. It is recorded once, as a change to the first
 * of them the user may know of: one for each would give away that there are others (`hidden` of a snapshot).
 */
export async function describeSource(
    database: Orm,
    actor: Actor,
    wanted: { name: string; kind: SourceKind; description: string; why?: string | undefined },
): Promise<Source> {
    const { source } = schema;
    const { name, kind, description, why } = wanted;
    return changeSettings(database, actor, (snapshot, write) => {
        const feeds = feedsNamed(snapshot, name).filter((feed) => feed.kind === kind);
        const [feed] = feeds;
        if (feed === undefined) {
            throw new Refused(404, 'That source is of another kind');
        }
        if (feeds.some((each) => !isSameSource(each, feed))) {
            throw new Refused(409, `That source has several sections. Say which one: ${choicesOf(feeds)}`);
        }
        if (feeds.every((each) => each.description === description)) {
            return unchanged(feed);
        }
        const changed = { ...feed, description };
        return {
            changes: [
                {
                    operation: 'source.describe',
                    subject: 'source',
                    subjectId: feed.id,
                    before: sharedOf(feed),
                    after: sharedOf(changed),
                    why,
                },
            ],
            statements: [
                write
                    .update(source)
                    .set({ description })
                    .where(
                        and(
                            eq(source.name, feed.name),
                            sql`${source.section} IS ${feed.section}`,
                            eq(source.kind, kind),
                        ),
                    ),
            ],
            answer: changed,
        };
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
 * Has the user follow the source, and clears the reason they did not. It takes the priority they gave the other feeds
 * of its title, unless they gave it one.
 */
export async function turnOnSource(database: Orm, actor: UserActor, id: number, why?: string): Promise<Source> {
    return changeSettings(database, actor, (snapshot, write) =>
        start(write, actor, feedIn(snapshot, id), snapshot, why),
    );
}

/**
 * The feeds a person means by a name, however it is capitalised, as the user has them: those of that title or, when none has
 * it, every section of the publication. Refuses a name with none, saying which titles hold it.
 */
function feedsNamed({ settings }: Snapshot, name: string): Source[] {
    const asked = name.toLowerCase();
    const titled = settings.sources.filter((feed) => titleOf(feed).toLowerCase() === asked);
    const feeds = titled.length > 0 ? titled : settings.sources.filter((feed) => feed.name.toLowerCase() === asked);
    if (feeds.length > 0) {
        return feeds;
    }
    const near = new Set(
        settings.sources.map((feed) => titleOf(feed)).filter((each) => each.toLowerCase().includes(asked)),
    );
    const hint = near.size === 0 ? '' : `. Did you mean: ${[...near].toSorted().slice(0, NEAR_NAMES).join('; ')}?`;
    throw new Refused(404, `No source is called that${hint}`);
}

/** Feeds as a refusal lists them to choose from. */
function choicesOf(feeds: readonly Source[]): string {
    return feeds.map((feed) => `${titleOf(feed)}, ${feed.feedUrl} (${standingText(feed)})`).join('; ');
}

/** The one feed meant of `feeds`, which are those of a name. Refuses when it is not told which. */
function oneOf(feeds: readonly Source[], feedUrl: string | undefined): Source {
    const [feed, another] = feedUrl === undefined ? feeds : feeds.filter((row) => row.feedUrl === feedUrl);
    if (feed === undefined) {
        throw new Refused(404, `That source has no such feed. It has: ${choicesOf(feeds)}`);
    }
    if (another !== undefined) {
        throw new Refused(409, `That source has several feeds. Say which one: ${choicesOf(feeds)}`);
    }
    return feed;
}

/**
 * Has the user follow one feed or stop following it, by its title because that is how a person says it. When several feeds
 * go by the name, as when it is a magazine's and not one of its sections', it has to be told which. A feed that is already
 * so is left as it is, its reason included; stopping one the user has said nothing of turns it down.
 *
 * @param feedUrl - The feed meant, when the name has several.
 */
export async function setFollowing(
    database: Orm,
    actor: UserActor,
    wanted: { name: string; following: boolean; why: string; feedUrl?: string | undefined },
): Promise<Source> {
    const { name, following, why, feedUrl } = wanted;
    return changeSettings(database, actor, (snapshot, write) => {
        const feed = oneOf(feedsNamed(snapshot, name), feedUrl);
        if (standingOn(feed) === (following ? 'followed' : 'stopped')) {
            return unchanged(feed);
        }
        return following ? start(write, actor, feed, snapshot, why) : stop(write, actor, feed, why);
    });
}

/** Where the user stands on the feed, with the reason they gave for stopping it. */
function standingText(feed: Source): string {
    const standing = standingOn(feed);
    return standing === 'stopped' ? `${standing}: ${String(feed.inactiveReason)}` : standing;
}

/**
 * The decision to give `priority` to `feed`, and to every other of its title and kind that the user follows or has turned
 * down. Each is recorded as a change.
 */
function prioritize(
    snapshot: Snapshot,
    write: Write,
    actor: UserActor,
    feed: Source,
    priority: Source['priority'],
    why: string | undefined,
): Decided<Source> {
    const operation = priority === 'normal' ? 'source.clear_priority' : 'source.set_priority';
    const said = snapshot.settings.sources
        .filter((each) => isSameSource(each, feed) && (each.id === feed.id || snapshot.said.has(each.id)))
        .filter((each) => each.priority !== priority)
        .map((each) => say(write, actor, each, operation, why, { priority }));
    return {
        changes: said.flatMap(({ changes }) => changes),
        statements: said.flatMap(({ statements }) => statements),
        answer: { ...feed, priority },
    };
}

/** Sets the priority of the source for the user. */
export async function setPriority(
    database: Orm,
    actor: UserActor,
    id: number,
    priority: Source['priority'],
    why?: string,
): Promise<Source> {
    return changeSettings(database, actor, (snapshot, write) =>
        prioritize(snapshot, write, actor, feedIn(snapshot, id), priority, why),
    );
}

/** Those of `feeds` the user follows. Refuses when there is none, since a priority is for a source they follow. */
function followedOf(feeds: readonly Source[]): Source[] {
    const followed = feeds.filter(({ active }) => active);
    if (followed.length === 0) {
        throw new Refused(409, 'The user does not follow that source, and a priority is for one they follow');
    }
    return followed;
}

/**
 * Sets the priority for the user of a source they follow, by its title because that is how a person says it. When they
 * follow several of the name it has to be told which, as setFollowing() has.
 */
export async function setPriorityByName(
    database: Orm,
    actor: UserActor,
    wanted: { name: string; priority: Source['priority']; why?: string; feedUrl?: string | undefined },
): Promise<Source> {
    const { name, priority, why, feedUrl } = wanted;
    return changeSettings(database, actor, (snapshot, write) => {
        const feeds = followedOf(feedsNamed(snapshot, name));
        // Those of one source take the priority together, so any of them will do.
        const isOne =
            feedUrl === undefined &&
            feeds.every((feed) => feeds.slice(0, 1).some((first) => isSameSource(first, feed)));
        return prioritize(snapshot, write, actor, oneOf(isOne ? feeds.slice(0, 1) : feeds, feedUrl), priority, why);
    });
}

/** Sets the priority for the user of a source they follow, as the button on the sources page does. */
export async function setPriorityByTitle(
    database: Orm,
    actor: UserActor,
    source: Titled,
    priority: Source['priority'],
): Promise<Source> {
    return changeSettings(database, actor, (snapshot, write) => {
        const feeds = followedOf(snapshot.settings.sources.filter((feed) => isSameSource(feed, source)));
        // Any one of them sets them all.
        return prioritize(snapshot, write, actor, oneOf(feeds.slice(0, 1), undefined), priority, undefined);
    });
}
