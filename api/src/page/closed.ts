import type { Closed, ItemState } from '@news/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { canOpen, opensAt } from './link';

/** How many closed items one request answers. */
const CLOSED_PAGE = 100;

/** A place in the list of closed items: the last one already answered. */
export interface Cursor {
    closedAt: string;
    id: string;
}

const CURSOR = /^(?<closedAt>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)_(?<id>.+)$/v;

/** The place `before` names, or undefined when it names none. */
export function parsedCursor(before: string): Cursor | undefined {
    const { closedAt, id } = CURSOR.exec(before)?.groups ?? {};
    return closedAt === undefined || id === undefined ? undefined : { closedAt, id };
}

/**
 * What the reader read, or what they would not, the latest first, a hundred from `before` on. Closing an item closes
 * every version of its story, so a story is one row: the version closed last and, of those closed together, the best
 * scored, which is the one the page showed, and it is listed by what was done with that one. Only a scored item can
 * reach the page to be closed, so only those are read.
 */
export async function readClosed(database: Orm, state: ItemState, before: Cursor | null): Promise<Closed> {
    const { item, itemState, score, source, storyItem } = schema;
    const found = await database
        .select({
            id: item.id,
            link: opensAt,
            title: item.title,
            source: source.name,
            publishedOn: item.publishedOn,
            state: itemState.state,
            closedAt: itemState.updatedAt,
            storyId: storyItem.storyId,
        })
        .from(itemState)
        .innerJoin(item, eq(item.id, itemState.itemId))
        .innerJoin(source, eq(source.id, item.sourceId))
        .innerJoin(score, eq(score.itemId, item.id))
        .leftJoin(storyItem, eq(storyItem.itemId, item.id))
        .where(
            and(
                eq(itemState.state, state),
                canOpen,
                before === null
                    ? undefined
                    : sql`(${itemState.updatedAt}, ${itemState.itemId}) < (${before.closedAt}, ${before.id})`,
                sql`NOT EXISTS (
                    SELECT 1 FROM item_state other
                    JOIN story_item other_story ON other_story.item_id = other.item_id
                    JOIN score other_score ON other_score.item_id = other.item_id
                    WHERE other_story.story_id = ${storyItem.storyId}
                    AND (other.updated_at, other_score.score, other.item_id)
                        > (${itemState.updatedAt}, ${score.score}, ${itemState.itemId})
                )`,
            ),
        )
        .orderBy(desc(itemState.updatedAt), desc(itemState.itemId))
        .limit(CLOSED_PAGE + 1)
        .all();
    const rows = found.slice(0, CLOSED_PAGE);
    const last = rows.at(-1);

    const stories = rows.map((row) => row.storyId).filter((storyId) => storyId !== null);
    const versions =
        stories.length === 0
            ? []
            : await database
                  .select({ id: storyItem.itemId, storyId: storyItem.storyId })
                  .from(storyItem)
                  .innerJoin(itemState, eq(itemState.itemId, storyItem.itemId))
                  .where(inArray(storyItem.storyId, stories))
                  .all();
    const byStory = Map.groupBy(versions, (version) => version.storyId);

    return {
        items: rows.map(({ storyId, ...row }) => ({
            ...row,
            ids: storyId === null ? [row.id] : (byStory.get(storyId) ?? []).map((version) => version.id).toSorted(),
        })),
        next: found.length > CLOSED_PAGE && last !== undefined ? `${last.closedAt}_${last.id}` : null,
    };
}
