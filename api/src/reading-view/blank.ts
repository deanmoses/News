import type { ReadingView } from '@news/shared';
import { and, desc, eq, lt } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { isGoing } from '../pipeline/going';
import { checkOf } from '../pipeline/health';
import { isWaiting } from '../pipeline/scores';
import { hasWaiting, idsOf } from '../pipeline/scoring';
import { followedBy } from '../settings/feeds';
import { followedPeople, recentlyRead } from './people';

/**
 * Why `username`, who follows something, has nothing at all to be shown, as the latest run explains it. A run that began
 * before the source or person they followed last cannot have brought what came of it, so to them it is as if it had not
 * been.
 */
export async function blankOf(database: Orm, username: string, now: Date): Promise<ReadingView['blank']> {
    const [followed, people] = await Promise.all([followedBy(database, username), followedPeople(database, username)]);
    if (followed.length === 0 && (await recentlyRead(database, username, now)).size === 0) {
        return 'unread';
    }
    const since = Math.max(...[...followed, ...people].map(({ at }) => Date.parse(at)));
    const waiting = await idsOf(database, username, isWaiting(database, username, now));
    const viewer = { username, follows: followed.map(({ name }) => name) };
    return checkOf(database, viewer, { since, unscored: waiting.length }, now);
}

/**
 * Whether the first news `username` ever had is still being scored. Each item is stored as it is scored, so until then
 * the reading view would hold only whichever one or two came first, and change under them.
 */
export async function isFirstComing(database: Orm, username: string, now: Date): Promise<boolean> {
    const { run, score } = schema;
    const latest = await database
        .select()
        .from(run)
        .where(eq(run.username, username))
        .orderBy(desc(run.id))
        .limit(1)
        .get();
    if (latest === undefined || !isGoing(latest, now)) {
        return false;
    }
    const earlier = await database
        .select({ itemId: score.itemId })
        .from(score)
        .where(and(eq(score.username, username), lt(score.createdAt, latest.createdAt)))
        .limit(1)
        .get();
    return earlier === undefined && (await hasWaiting(database, username, now));
}
