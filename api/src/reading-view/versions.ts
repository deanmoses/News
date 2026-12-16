/** An item as a version of a cluster. */
interface Version {
    id: string;
    /** The cluster it is a version of, when it shares one with other items. */
    clusterId: number | null;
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
