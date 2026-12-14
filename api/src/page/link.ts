import type { SourceKind } from '@news/shared';
import { sql } from 'drizzle-orm';
import { schema } from '../db';

// A podcast episode opens in Apple Podcasts and nowhere else: the pipeline finds its page there, and until it has,
// the episode is not shown, on the page or in any list or search.

/** Where the reader is sent for an item: a podcast episode's page in Apple Podcasts, anything else's own link. */
export const opensAt = sql<string>`coalesce(${schema.item.appleLink}, ${schema.item.link})`;

/** Whether an item can be shown, in SQL: anything not a podcast, and a podcast episode found in Apple Podcasts. */
export const canOpen = sql`(${schema.source.kind} <> 'listen' OR ${schema.item.appleLink} IS NOT NULL)`;

/** Whether an item can be shown, as `canOpen` says in SQL. */
export function isOpenable(item: { tab: SourceKind; appleLink: string | null }): boolean {
    return item.tab !== 'listen' || item.appleLink !== null;
}
