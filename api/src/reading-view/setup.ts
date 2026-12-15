import type { ReadingView } from '@news/shared';
import { and, eq } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { readAbout } from '../settings/about';

/** What `reader` has yet to do to be set up. A new one has neither sources nor preferences, and sets up by MCP. */
export async function setupOf(database: Orm, reader: string): Promise<ReadingView['setup']> {
    const { readerDislike, follow, readerLike } = schema;
    const [followed, about, like, dislike] = await Promise.all([
        database
            .select({ id: follow.sourceId })
            .from(follow)
            .where(and(eq(follow.username, reader), eq(follow.active, true)))
            .limit(1)
            .get(),
        readAbout(database, reader),
        database.select({ id: readerLike.id }).from(readerLike).where(eq(readerLike.username, reader)).limit(1).get(),
        database
            .select({ id: readerDislike.id })
            .from(readerDislike)
            .where(eq(readerDislike.username, reader))
            .limit(1)
            .get(),
    ]);
    if (followed === undefined) {
        return 'sources';
    }
    return about === null && like === undefined && dislike === undefined ? 'preferences' : null;
}
