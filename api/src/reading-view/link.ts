import { type SQL, and, eq, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { scoreOf } from '../pipeline/scores';

// What the user can be shown, and where an item sends them. A podcast episode opens in Apple Podcasts and nowhere
// else: the pipeline finds its page there, and until it has, the episode is not shown, in the tabs or in any list or
// search. One that Apple does not list after two days opens its show's page there, where the user can look for it. Every list reads its items through shownItems(), so none can forget that. The reading view alone reads
// every item, since a cluster stands by all its versions, and leaves out what canOpen says it cannot show.

/** The page in Apple Podcasts of the show an item is from, null for anything not from a podcast known there. */
const showPage = sql`'https://podcasts.apple.com/podcast/id' || ${schema.source.applePodcastsId}`;

/**
 * Where the user is sent for an item: a podcast episode's page in Apple Podcasts, or its show's while it has none, and
 * anything else's own link. Only a podcast has an id there.
 */
export const opensAt = sql<string>`coalesce(${schema.item.appleLink}, ${showPage}, ${schema.item.link})`;

/**
 * Whether an item can be shown: anything not a podcast, a podcast episode found in Apple Podcasts, and one that has not
 * been in two days and whose show has.
 */
export const canOpen = sql<boolean>`(
    ${schema.source.kind} <> 'listen'
    OR ${schema.item.appleLink} IS NOT NULL
    OR (
        ${schema.source.applePodcastsId} IS NOT NULL
        AND ${schema.item.createdAt} <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 days')
    )
)`;

/** What `username` did with an item, as the condition that joins `item_state` to `item`. */
export function closedBy(username: string): SQL | undefined {
    return and(eq(schema.itemState.itemId, schema.item.id), eq(schema.itemState.username, username));
}

/**
 * Every scored item the user can be shown that `where` holds for, with all any list says of it: its source, its
 * score, what the user did with it and its cluster.
 */
export function shownItems(database: Orm, username: string, where?: SQL) {
    const { item, itemState, score, source, clusterItem } = schema;
    return database
        .select({
            id: item.id,
            tab: source.kind,
            link: opensAt,
            title: item.title,
            summary: item.summary,
            source: source.name,
            publishedOn: item.publishedOn,
            score: score.score,
            category: score.category,
            why: score.reason,
            likes: score.likes,
            dislikes: score.dislikes,
            duplicateOf: score.duplicateOf,
            cadence: source.cadence,
            seenAt: item.createdAt,
            clusterId: clusterItem.clusterId,
            state: itemState.state,
            closedAt: itemState.updatedAt,
        })
        .from(item)
        .innerJoin(score, scoreOf(username))
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(itemState, closedBy(username))
        .leftJoin(clusterItem, eq(clusterItem.itemId, item.id))
        .where(and(canOpen, where));
}
