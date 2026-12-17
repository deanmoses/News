import { type SQL, and, sql } from 'drizzle-orm';
import { type Orm, isAmong, schema } from '../db';

// What every list shares of clusters: which versions one has, and how it is shown as one. Where a cluster stands once a version of
// it is closed is in standing.ts. Which version shows is each list's own to say, by the order it gives its rows.

/** An item as a version of a cluster. */
interface Version {
    id: string;
    /** The cluster it is a version of, when it shares one with other items. */
    clusterId: number | null;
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
