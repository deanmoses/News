import { type SharedSource, type Source, type SourcePriority, titleOf } from '@news/shared';
import { and, asc, eq, isNull, max } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { siteIcons } from '../reading-view/icons';
import { type UserActor, Refused } from './changes';
import { type Titled, feedsKnownTo, isSameSource } from './feeds';
import { changeSettings } from './save';
import { start, stop } from './sources';

// What every user may know of the others' sources: that one is followed, and by whom. What they think of it stays
// theirs, so nothing here reads another user's priority, nor says that someone stopped a source or turned it down.

/** The reason kept for a source stopped with a button, which asks for none. An AI that reads it can ask. */
const UNFOLLOWED = 'Unfollowed on the site, without saying why';

/** A source's title and kind, which together are what a user takes for one source. */
function keyOf(source: Titled): string {
    return JSON.stringify([source.kind, source.name, source.section]);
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
 * What a source is to the user, by its feeds. Those they follow say, since the scorer goes by those alone; one they
 * follow none of says what it would be if they did.
 */
function priorityIn(feeds: readonly Source[]): SourcePriority {
    const followed = feeds.filter(({ active }) => active);
    const telling = followed.length > 0 ? followed : feeds;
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
            // A section that has brought nothing yet is on the site, and has the icon, of the publication's others.
            const links = [
                ...its,
                ...feeds.filter(({ name, kind }) => name === first.name && kind === first.kind),
            ].flatMap(({ id }) => latest.get(id) ?? []);
            const names = new Set(its.flatMap(({ id }) => byFeed.get(id) ?? []));
            return {
                name: first.name,
                section: first.section,
                kind: first.kind,
                description: its.find(({ description }) => description !== null)?.description ?? null,
                site: its.map((feed) => siteOf(feed, links[0])).find((site) => site !== null) ?? null,
                icon: links.map((link) => iconFor(link)).find((icon) => icon !== null) ?? null,
                following: names.has(username),
                priority: priorityIn(feeds.filter((feed) => isSameSource(feed, first))),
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

/** The title as the alphabet has it, in which "The Canal" is under C. */
function filedAs(source: SharedSource): string {
    return titleOf(source).replace(/^the\s+/iv, '');
}

/**
 * Has the user follow a source or stop, as its button does, with every feed of its title and kind. Following takes
 * the feeds that anyone follows, and those the same button stopped, so that pressing it again undoes it. A feed the user
 * gave a reason for stopping is left stopped, unless the source has no other.
 */
export async function setFollowingAll(
    database: Orm,
    actor: UserActor,
    source: Titled,
    following: boolean,
): Promise<{ following: boolean }> {
    return changeSettings(database, actor, (snapshot, write) => {
        const named = snapshot.settings.sources.filter((feed) => isSameSource(feed, source));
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
