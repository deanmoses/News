/**
 * Does `work` for each of `items`, at most `limit` at a time, and answers the results in the items' order. Rejects with
 * the first failure, so work that may fail catches its own.
 */
export async function pooled<Item, Result>(
    items: readonly Item[],
    limit: number,
    work: (item: Item) => Promise<Result>,
): Promise<Result[]> {
    const results: Result[] = [];
    // One iterator between the workers, so each takes the next item nobody has.
    const queue = items.entries();
    async function worker(): Promise<void> {
        for (const [index, item] of queue) {
            results[index] = await work(item);
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return results;
}

/** `items` in runs of at most `size`. */
export function chunks<Item>(items: readonly Item[], size: number): Item[][] {
    return Array.from({ length: Math.ceil(items.length / size) }, (_unused, index) =>
        items.slice(index * size, (index + 1) * size),
    );
}
