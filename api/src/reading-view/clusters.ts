import type { SourceKind } from '@news/shared';
import { type SQL, and, sql } from 'drizzle-orm';
import { type Orm, isAmong, schema } from '../db';

// What every list shares of clusters: which versions one has, and how it is shown as one. Where a cluster stands once a version of
// it is closed is in standing.ts. Which version shows is each list's own to say, by the order it gives its rows, but for a closed
// cluster's, which isListedVersion() says.

/** An item as a version of a cluster. */
interface Version {
    id: string;
    /** The cluster it is a version of, when it shares one with other items. */
    clusterId: number | null;
}

/**
 * Whether the closed item a query is at is the one its cluster is listed by, of the versions `username` closed: the one
 * closed last and, of those closed together, the best scored, which is the one that showed while it was open. With
 * `tab`, of the versions of that kind alone, since each tab lists a cluster by its own. An item in no cluster always
 * is. The query joins `item_state`, `score` and `story_item` to the item.
 */
export function isListedVersion(username: string, tab?: SourceKind): SQL {
    const { itemState, score, clusterItem } = schema;
    const ofTab =
        tab === undefined
            ? sql`1`
            : sql`EXISTS (
                SELECT 1 FROM item other_item
                JOIN source other_source ON other_source.id = other_item.source_id
                WHERE other_item.id = other.item_id AND other_source.kind = ${tab}
            )`;
    return sql`NOT EXISTS (
        SELECT 1 FROM item_state other
        JOIN story_item other_version ON other_version.item_id = other.item_id
        JOIN score other_score ON other_score.item_id = other.item_id
            AND other_score.username = other.username
        WHERE other_version.story_id = ${clusterItem.clusterId}
        AND other.username = ${username}
        AND ${ofTab}
        AND (other.updated_at, other_score.score, other.item_id)
            > (${itemState.updatedAt}, ${score.score}, ${itemState.itemId})
    )`;
}

/** The clusters that `rows` are versions of, each once. */
export function clustersOf(rows: readonly Pick<Version, 'clusterId'>[]): number[] {
    return [...new Set(rows.flatMap(({ clusterId }) => clusterId ?? []))];
}

/**
 * A function answering the ids of every version of an item's cluster among `rows`, whatever each scored, the item's own
 * included: what closing it closes. One in no cluster has its own alone.
 */
export function versionIds(rows: readonly Version[]): (row: Version) => string[] {
    const clusters = Map.groupBy(rows, (row) => row.clusterId);
    return ({ id, clusterId }) =>
        (clusterId === null ? undefined : clusters.get(clusterId))?.map((version) => version.id).toSorted() ?? [id];
}

/** The versions of the clusters that `rows` are versions of, whoever's they are: those that `where` holds for, or all. */
export async function versionsIn(
    database: Orm,
    rows: readonly Pick<Version, 'clusterId'>[],
    where?: SQL,
): Promise<Version[]> {
    const { clusterItem } = schema;
    const clusters = clustersOf(rows);
    return clusters.length === 0
        ? []
        : database
              .select({ id: clusterItem.itemId, clusterId: clusterItem.clusterId })
              .from(clusterItem)
              .where(and(isAmong(clusterItem.clusterId, clusters), where))
              .all();
}

/** `rows` with each cluster once, as the first of its versions there. */
export function onePerCluster<Row extends Version>(rows: readonly Row[]): Row[] {
    const first = new Map(rows.toReversed().map((row) => [row.clusterId, row]));
    return rows.filter((row) => row.clusterId === null || first.get(row.clusterId) === row);
}

/**
 * `rows`, a table with an `item_id`, with each row once for every version of that item's cluster, its own included, as
 * `version_id`.
 */
export function everyVersion(rows: SQL): SQL {
    return sql`(
        SELECT named.*, coalesce(version.item_id, named.item_id) AS version_id
        FROM ${rows} named
        LEFT JOIN story_item own ON own.item_id = named.item_id
        LEFT JOIN story_item version ON version.story_id = own.story_id
    )`;
}
