import { type Orm, schema } from '../db';
import { type FeedItem, itemId } from './feed';
import { chunks } from './pool';

/** Rows per insert. D1 takes at most 100 bound values in a statement. */
const ROWS_PER_INSERT = 10;

/**
 * Stores the items of one source that the database does not have, and answers how many those were. An item already
 * there, under this source or another that carries the same link, is left exactly as it is.
 */
export async function storeItems(database: Orm, sourceId: number, items: readonly FeedItem[]): Promise<number> {
    const rows = await Promise.all(items.map(async (item) => ({ ...item, id: await itemId(item.link), sourceId })));
    let stored = 0;
    for (const chunk of chunks(rows, ROWS_PER_INSERT)) {
        const inserted = await database
            .insert(schema.item)
            .values(chunk)
            .onConflictDoNothing()
            .returning({ id: schema.item.id });
        stored += inserted.length;
    }
    return stored;
}
