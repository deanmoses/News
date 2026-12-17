import { type SharedSource, type Source, titleOf } from '@news/shared';
import { and, asc, eq, isNull, max } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { siteIcons } from '../reading-view/icons';
import { feedsKnownTo } from './feeds';
import { UNFOLLOWED } from './sources';

// What every user may know of the others' sources: that one is followed, and by whom. What they think of it stays
// theirs, so nothing here reads another user's priority, nor says that someone stopped a source or turned it down.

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
    return feeds
        .filter(({ id, inactiveReason }) => byFeed.has(id) || inactiveReason === UNFOLLOWED)
        .map((feed) => {
            const { id, name, section, kind, description, priority, feedUrl } = feed;
            // A section that has brought nothing yet is on the site, and has the icon, of the publication's others.
            const links = [feed, ...feeds.filter((other) => other.name === name && other.kind === kind)].flatMap(
                (each) => latest.get(each.id) ?? [],
            );
            return {
                id,
                name,
                section,
                kind,
                description,
                site: siteOf(feed, links[0]),
                icon: links.map((link) => iconFor(link)).find((icon) => icon !== null) ?? null,
                following: feed.active,
                priority,
                feedUrl,
                followedBy: (byFeed.get(id) ?? []).filter((follower) => follower !== username),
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
