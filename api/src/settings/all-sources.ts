import { type SharedSource, type Source, momentOf, titleOf } from '@news/shared';
import { and, asc, eq, exists, isNotNull, isNull, lte, max, not, or } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { siteIcons } from '../reading-view/icons';
import { feedsOf, isFollowed } from './feeds';
import { UNFOLLOWED } from './sources';

// The sources there are, for a user to choose from, with who follows each. Every user may know of every source. What
// another thinks of one is in their own row of `follow`, which nothing here reads but to say that they follow it.
//
// Moses's rule: the only reason not to offer a source is that its feed is broken or dead. That someone stopped it or turned
// it down is their own taste, and it may be good for someone else.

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

/** How long a feed has not answered before it counts as dead, so that a bad week does not take a source off the list. */
const DEAD_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The feeds a list offers to be followed, each with the site it was on when it was added, by the feed's id: one whose
 * address is known to be a feed, since somebody follows it or it has answered, to a run or as it was added, and that is not
 * dead. One that was only turned down has never been asked, and may be no feed at all.
 *
 * A feed nobody follows is not asked, so one that dies then is found out when someone next follows it.
 */
export async function listed(database: Orm, now = new Date()): Promise<Map<number, string | null>> {
    const { source, sourceRetry } = schema;
    const dead = database
        .select({ id: sourceRetry.sourceId })
        .from(sourceRetry)
        .where(
            and(
                eq(sourceRetry.sourceId, source.id),
                eq(sourceRetry.subject, 'feed'),
                lte(sourceRetry.failingSince, momentOf(new Date(now.getTime() - DEAD_MS))),
            ),
        );
    const rows = await database
        .select({ id: source.id, site: source.site })
        .from(source)
        .where(
            and(
                or(isFollowed(database), isNotNull(source.feedCollectedAt), isNotNull(source.feedCheckedAt)),
                not(exists(dead)),
            ),
        )
        .all();
    return new Map(rows.map(({ id, site }) => [id, site]));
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
 * Every source that `username` follows or could, as listed() has it: those that most follow first, and then by name, so
 * that what nobody follows yet is last. One that `username` stopped with the button is there too, whatever has become of its
 * feed, so that they can follow it again.
 */
export async function readAllSources(database: Orm, username: string): Promise<SharedSource[]> {
    const [feeds, byFeed, latest, iconFor, sites] = await Promise.all([
        feedsOf(database, username),
        followers(database),
        latestLinks(database),
        siteIcons(database),
        listed(database),
    ]);
    return feeds
        .filter(({ id, active, inactiveReason }) => active || sites.has(id) || inactiveReason === UNFOLLOWED)
        .map((feed) => {
            const { id, name, section, kind, description, priority, feedUrl } = feed;
            // A source that has brought nothing yet is on the site, and has the icon, it had when it was added, or else
            // of the publication's other sections.
            const links = [feed, ...feeds.filter((other) => other.name === name && other.kind === kind)].flatMap(
                (each) => latest.get(each.id) ?? sites.get(each.id) ?? [],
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
