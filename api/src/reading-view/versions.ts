/** An item as a version of a story. */
interface Version {
    id: string;
    /** The story it is a version of, when it shares one with other items. */
    storyId: number | null;
}

/**
 * A function answering the ids of every version of an item's story among `rows`, whatever each scored, the item's own
 * included: what closing it closes. One in no story has its own alone.
 */
export function versionIds(rows: readonly Version[]): (row: Version) => string[] {
    const stories = Map.groupBy(rows, (row) => row.storyId);
    return ({ id, storyId }) =>
        (storyId === null ? undefined : stories.get(storyId))?.map((version) => version.id).toSorted() ?? [id];
}
