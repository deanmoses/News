import { type Closed, type ItemState, MOMENT, type Moment } from '@news/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, schema } from '../db';
import { shownItems } from './link';
import { readers } from './people';

/** How many closed items one request answers. */
const CLOSED_MAX = 100;

/** A place in the list of closed items: the last one already answered. */
export interface Cursor {
    closedAt: Moment;
    id: string;
}

const CURSOR = /^(?<closedAt>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)_(?<id>.+)$/v;

/** The place `before` names, or undefined when it names none. */
export function parsedCursor(before: string): Cursor | undefined {
    const { closedAt, id } = CURSOR.exec(before)?.groups ?? {};
    const moment = valibot.safeParse(MOMENT, closedAt);
    return id === undefined || !moment.success ? undefined : { closedAt: moment.output, id };
}

/**
 * The items of one closed list, those closed before `before` when it is given. Closing an item closes every version of
 * its cluster, so a cluster is one row: the version closed last and, of those closed together, the best scored, which is
 * the one the tabs showed, and it is listed by what was done with that one. Only a scored item is ever shown to be
 * closed, so only those are read.
 */
function closedItems(database: Orm, username: string, state: ItemState, before: Cursor | null) {
    const { itemState, score, clusterItem } = schema;
    return shownItems(
        database,
        username,
        and(
            eq(itemState.state, state),
            before === null
                ? undefined
                : sql`(${itemState.updatedAt}, ${itemState.itemId}) < (${before.closedAt}, ${before.id})`,
            sql`NOT EXISTS (
                    SELECT 1 FROM item_state other
                    JOIN story_item other_version ON other_version.item_id = other.item_id
                    JOIN score other_score ON other_score.item_id = other.item_id
                        AND other_score.username = other.username
                    WHERE other_version.story_id = ${clusterItem.clusterId}
                    AND other.username = ${username}
                    AND (other.updated_at, other_score.score, other.item_id)
                        > (${itemState.updatedAt}, ${score.score}, ${itemState.itemId})
                )`,
        ),
    );
}

/** Whether the closed list has anything in it. */
export async function hasClosed(database: Orm, username: string, state: ItemState): Promise<boolean> {
    return (await closedItems(database, username, state, null).limit(1).all()).length > 0;
}

/** What the user read, or what they would not, the latest first, a hundred from `before` on. */
export async function readClosed(
    database: Orm,
    username: string,
    state: ItemState,
    before: Cursor | null,
): Promise<Closed> {
    const { itemState, clusterItem } = schema;
    const found = await closedItems(database, username, state, before)
        .orderBy(desc(itemState.updatedAt), desc(itemState.itemId))
        .limit(CLOSED_MAX + 1)
        .all();
    // Each row was closed `state`, as the query asked.
    const rows = found.slice(0, CLOSED_MAX).map((row) => ({ ...row, state, closedAt: row.closedAt ?? row.seenAt }));
    const last = rows.at(-1);

    const clusters = rows.map((row) => row.clusterId).filter((clusterId) => clusterId !== null);
    const versions =
        clusters.length === 0
            ? []
            : await database
                  .select({ id: clusterItem.itemId, clusterId: clusterItem.clusterId })
                  .from(clusterItem)
                  .innerJoin(itemState, and(eq(itemState.itemId, clusterItem.itemId), eq(itemState.username, username)))
                  .where(inArray(clusterItem.clusterId, clusters))
                  .all();
    const byCluster = Map.groupBy(versions, (version) => version.clusterId);
    const readBy = await readers(
        database,
        username,
        rows.map(({ id }) => id),
    );

    return {
        items: rows.map((row) => ({
            id: row.id,
            ids:
                row.clusterId === null
                    ? [row.id]
                    : (byCluster.get(row.clusterId) ?? []).map((version) => version.id).toSorted(),
            link: row.link,
            title: row.title,
            source: row.source,
            publishedOn: row.publishedOn,
            state: row.state,
            closedAt: row.closedAt,
            readBy: readBy(row.id),
        })),
        next: found.length > CLOSED_MAX && last !== undefined ? `${last.closedAt}_${last.id}` : null,
    };
}
