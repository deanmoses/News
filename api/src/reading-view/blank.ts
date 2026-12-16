import type { ReadingView } from '@news/shared';
import { and, eq } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { checkOf } from '../pipeline/runs';
import { isWaiting } from '../pipeline/scores';
import { idsOf } from '../pipeline/scoring';

/**
 * Why `reader`, who follows something, has nothing at all to be shown, as the latest run explains it. A run that began
 * before the source they followed last cannot have brought its items, so to them it is as if it had not been.
 */
export async function blankOf(database: Orm, reader: string, now: Date): Promise<ReadingView['blank']> {
    const { follow, source } = schema;
    const followed = await database
        .select({ name: source.name, at: follow.createdAt })
        .from(follow)
        .innerJoin(source, eq(source.id, follow.sourceId))
        .where(and(eq(follow.username, reader), eq(follow.active, true)))
        .all();
    const since = Math.max(...followed.map(({ at }) => Date.parse(at)));
    const waiting = await idsOf(database, reader, isWaiting(database, reader, now));
    return checkOf(database, { names: followed.map(({ name }) => name), since, unscored: waiting.length }, now);
}
