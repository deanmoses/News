import { type ReadingView, momentOf } from '@news/shared';
import { and, desc, eq, lt } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { type Row, isGoing } from '../pipeline/going';
import { checkOf } from '../pipeline/health';
import { isWaiting } from '../pipeline/scores';
import { followedSince } from '../pipeline/runs';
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

/** The run that `username` has going, if one is. */
async function goingFor(database: Orm, username: string, now: Date): Promise<Row | undefined> {
    const { run } = schema;
    const latest = await database
        .select()
        .from(run)
        .where(eq(run.username, username))
        .orderBy(desc(run.id))
        .limit(1)
        .get();
    return latest !== undefined && isGoing(latest, now) ? latest : undefined;
}

/** How long after a user follows something its news is looked out for. It takes a minute or so. */
const COMING_MS = 10 * 60 * 1000;

/** Whether the news of what `username` has just followed is on its way: a run of theirs is going that brings it. */
export async function isNewsComing(database: Orm, username: string, now: Date): Promise<boolean> {
    if ((await goingFor(database, username, now)) === undefined) {
        return false;
    }
    const since = momentOf(new Date(now.getTime() - COMING_MS));
    return (await followedSince(database, username, since)).latest !== null;
}

/**
 * Whether the first news `username` ever had is still being scored. Each item is stored as it is scored, so until then
 * the reading view would hold only whichever one or two came first, and change under them.
 */
export async function isFirstComing(database: Orm, username: string, now: Date): Promise<boolean> {
    const { score } = schema;
    const latest = await goingFor(database, username, now);
    if (latest === undefined) {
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
