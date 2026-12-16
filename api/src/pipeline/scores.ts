import { type SQL, eq } from 'drizzle-orm';
import { schema } from '../db';

/** The condition that joins `score` to `item`. Every query that reads an item's score joins it by this. */
export function scoreOf(): SQL {
    return eq(schema.score.itemId, schema.item.id);
}
