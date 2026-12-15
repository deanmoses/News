import { momentOf } from '@news/shared';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { type FeedItem, PARSER_VERSION } from './feed';
import type { Validators } from './fetch';
import { chunks } from './pool';

/** Rows per insert. D1 takes at most 100 bound values in a statement. */
const ROWS_PER_INSERT = 10;

/** An item's id: the first ten hex digits of the SHA-1 of its link, as the prototype made them. */
export async function itemId(link: string): Promise<string> {
    const hash = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(link));
    const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return hex.slice(0, 10);
}

/**
 * Stores the items of one source that the database does not have, and answers how many those were. An item already
 * there, under this source or another that carries the same link, is left exactly as it is; that this source carries
 * another's item too is recorded beside it.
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
        if (inserted.length < chunk.length) {
            await recordAlsoIn(
                database,
                sourceId,
                chunk.map(({ id }) => id),
            );
        }
    }
    return stored;
}

/** Records that a source carries those of the items `ids` that are stored under another. */
async function recordAlsoIn(database: Orm, sourceId: number, ids: readonly string[]): Promise<void> {
    const { item, itemAlsoIn } = schema;
    const elsewhere = await database
        .select({ itemId: item.id })
        .from(item)
        .where(and(inArray(item.id, [...ids]), ne(item.sourceId, sourceId)))
        .all();
    if (elsewhere.length > 0) {
        await database
            .insert(itemAlsoIn)
            .values(elsewhere.map(({ itemId: id }) => ({ itemId: id, sourceId })))
            .onConflictDoNothing();
    }
}

/** What a run got from one feed: its items and the validators of the copy they came from, or nothing new to read. */
export type Collected = { changed: true; items: readonly FeedItem[]; validators: Validators } | { changed: false };

/**
 * Stores what a run got from one source's feed and answers how many items were new. Records that the feed answered.
 * The copy's validators are kept only once its items are stored, so a feed that could not be stored is read again
 * next run.
 */
export async function storeFeed(database: Orm, sourceId: number, feed: Collected, now: Date): Promise<number> {
    const stored = feed.changed ? await storeItems(database, sourceId, feed.items) : 0;
    await database
        .update(schema.source)
        .set({
            feedCollectedAt: momentOf(now),
            ...(feed.changed && {
                feedEtag: feed.validators.etag,
                feedLastModified: feed.validators.lastModified,
                feedParser: PARSER_VERSION,
            }),
        })
        .where(eq(schema.source.id, sourceId));
    return stored;
}
