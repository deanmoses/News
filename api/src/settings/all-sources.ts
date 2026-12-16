import type { SharedSource, Source, SourceKind, SourcePriority } from '@news/shared';
import { and, asc, eq, isNull, max } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { siteIcons } from '../reading-view/icons';
import { type UserActor, Refused } from './changes';
import { feedsKnownTo } from './feeds';
import { changeSettings } from './save';
import { start, stop } from './sources';

// What every user may know of the others' sources: that one is followed, and by whom. What they think of it stays
// theirs, so nothing here reads another user's priority, nor says that someone stopped a source or turned it down.

/** The reason kept for a source stopped with a button, which asks for none. An AI that reads it can ask. */
const UNFOLLOWED = 'Unfollowed on the site, without saying why';

/** A source's name and kind, which together are what a user takes for one source. */
interface Named {
    name: string;
    kind: SourceKind;
}

function keyOf({ name, kind }: Named): string {
    return `${kind} ${name}`;
}

/** Who follows each feed, by its id. One who was removed does not count. */
export async function followers(database: Orm): Promise<Map<number, string[]>> {
    const { follow, user } = schema;
    const rows = await database
        .select({ id: follow.sourceId, username: follow.username })
        .from(follow)
        .innerJoin(user, and(eq(user.username, follow.username), isNull(user.removedAt)))
        .where(eq(follow.active, true))
        .orderBy(asc(follow.username))
        .all();
    return new Map(
        [...Map.groupBy(rows, ({ id }) => id)].map(([id, its]) => [id, its.map(({ username }) => username)]),
    );
}

/** A link of the latest item of each feed that has one, by the feed's id. */
export async function latestLinks(database: Orm): Promise<Map<number, string>> {
    const { item } = schema;
    // SQLite takes the other columns from the row that holds the max().
    const rows = await database
        .select({ id: item.sourceId, link: item.link, publishedOn: max(item.publishedOn) })
        .from(item)
        .groupBy(item.sourceId)
        .all();
    return new Map(rows.map(({ id, link }) => [id, link]));
}

/**
 * Where the source itself is, since a feed's address is nothing to read: a channel's or a show's page by its id, or the
 * site the latest article is on. Null for a podcast Apple does not list, whose episodes are on a host of audio files, and
 * for a site that has brought nothing yet.
 */
export function siteOf({ kind, feedUrl, applePodcastsId }: Source, latest: string | undefined): string | null {
    if (kind === 'listen') {
        return applePodcastsId === null ? null : `https://podcasts.apple.com/podcast/id${String(applePodcastsId)}`;
    }
    const channel = new URL(feedUrl).searchParams.get('channel_id');
    if (kind === 'watch' && channel !== null) {
        return `https://www.youtube.com/channel/${encodeURIComponent(channel)}`;
    }
    return latest === undefined || !URL.canParse(latest) ? null : new URL(latest).origin;
}

/**
 * What the source of a name is to the user. The feeds they follow say, since the scorer goes by those alone; one they
 * follow none of says what it would be if they did.
 */
function priorityIn(feeds: readonly Source[], name: string): SourcePriority {
    const named = feeds.filter((feed) => feed.name === name);
    const followed = named.filter(({ active }) => active);
    const telling = followed.length > 0 ? followed : named;
    return telling.find(({ priority }) => priority !== 'normal')?.priority ?? 'normal';
}

/**
 * Every source that anyone follows, as `username` may know it: those that most follow first, and then by name. One that
 * `username` stopped with the button is there too, though nobody else follows it, so that they can follow it again. Only
 * they are told of it.
 */
export async function readAllSources(database: Orm, username: string): Promise<SharedSource[]> {
    const [feeds, byFeed, latest, iconFor] = await Promise.all([
        feedsKnownTo(database, username),
        followers(database),
        latestLinks(database),
        siteIcons(database),
    ]);
    const offered = feeds.filter(({ id, inactiveReason }) => byFeed.has(id) || inactiveReason === UNFOLLOWED);
    return [...Map.groupBy(offered, keyOf).values()]
        .flatMap((its) => {
            const [first] = its;
            if (first === undefined) {
                return [];
            }
            const own = its.filter(({ active }) => active);
            const names = new Set(its.flatMap(({ id }) => byFeed.get(id) ?? []));
            return {
                name: first.name,
                kind: first.kind,
                description: its.find(({ description }) => description !== null)?.description ?? null,
                site: its.map((feed) => siteOf(feed, latest.get(feed.id))).find((site) => site !== null) ?? null,
                icon: its.map(({ id }) => iconFor(latest.get(id) ?? '')).find((icon) => icon !== null) ?? null,
                following: names.has(username),
                priority: priorityIn(feeds, first.name),
                feedUrls: (own.length > 0 ? own : its).map(({ feedUrl }) => feedUrl),
                followedBy: [...names].filter((name) => name !== username).toSorted(),
            };
        })
        .toSorted(
            (one, other) =>
                followerCount(other) - followerCount(one) || filedAs(one).localeCompare(filedAs(other), 'en'),
        );
}

function followerCount({ following, followedBy }: SharedSource): number {
    return followedBy.length + Number(following);
}

/** The name as the alphabet has it, in which "The Canal" is under C. */
function filedAs({ name }: SharedSource): string {
    return name.replace(/^the\s+/iv, '');
}

/**
 * Has the user follow a source or stop, all its feeds together, as a button for the whole of it does. Following takes
 * the feeds that anyone follows, and those the same button stopped, so that pressing it again undoes it. A feed the user
 * gave a reason for stopping is left stopped, unless the source has no other.
 */
export async function setFollowingAll(
    database: Orm,
    actor: UserActor,
    { name, kind }: Named,
    following: boolean,
): Promise<{ following: boolean }> {
    return changeSettings(database, actor, (snapshot, write) => {
        const named = snapshot.settings.sources.filter((feed) => feed.name === name && feed.kind === kind);
        const decided = following
            ? toFollow(named, snapshot.followed).map((feed) => start(write, actor, feed, snapshot, undefined))
            : named.filter(({ active }) => active).map((feed) => stop(write, actor, feed, UNFOLLOWED));
        return {
            changes: decided.flatMap(({ changes }) => changes),
            statements: decided.flatMap(({ statements }) => statements),
            answer: { following },
        };
    });
}

/** Which feeds of a source to follow with all of it. Refuses a source with none. */
function toFollow(named: readonly Source[], followed: ReadonlySet<number>): readonly Source[] {
    const offered = named.filter(({ id, inactiveReason }) => followed.has(id) || inactiveReason === UNFOLLOWED);
    if (offered.length === 0) {
        throw new Refused(404, 'Nobody here follows that source any more');
    }
    const welcome = offered.filter(({ inactiveReason }) => inactiveReason === null || inactiveReason === UNFOLLOWED);
    return welcome.length === 0 ? offered : welcome;
}
