import { type SQL, and, eq, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { scoreOf } from '../pipeline/scores';

// What the reader can be shown, and where an item sends them. A podcast episode opens in Apple Podcasts and nowhere
// else: the pipeline finds its page there, and until it has, the episode is not shown, in the tabs or in any list or
// search. Every list reads its items through shownItems(), so none can forget that. The reading view alone reads
// every item, since a story stands by all its versions, and leaves out what canOpen says it cannot show.

/** Where the reader is sent for an item: a podcast episode's page in Apple Podcasts, anything else's own link. */
export const opensAt = sql<string>`coalesce(${schema.item.appleLink}, ${schema.item.link})`;

/** Whether an item can be shown: anything not a podcast, and a podcast episode found in Apple Podcasts. */
export const canOpen = sql<boolean>`(${schema.source.kind} <> 'listen' OR ${schema.item.appleLink} IS NOT NULL)`;

/** What `reader` did with an item, as the condition that joins `item_state` to `item`. */
export function closedBy(reader: string): SQL | undefined {
    return and(eq(schema.itemState.itemId, schema.item.id), eq(schema.itemState.username, reader));
}

/**
 * Every scored item the reader can be shown that `where` holds for, with all any list says of it: its source, its
 * score, what the reader did with it and its story.
 */
export function shownItems(database: Orm, reader: string, where?: SQL) {
    const { item, itemState, score, source, storyItem } = schema;
    return database
        .select({
            id: item.id,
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
            storyId: storyItem.storyId,
            state: itemState.state,
            closedAt: itemState.updatedAt,
        })
        .from(item)
        .innerJoin(score, scoreOf(reader))
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(itemState, closedBy(reader))
        .leftJoin(storyItem, eq(storyItem.itemId, item.id))
        .where(and(canOpen, where));
}
