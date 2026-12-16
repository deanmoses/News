import { and, count, eq, isNull } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { MAX_PER_FEED } from './feed';
import { isWaiting } from './scores';
import { centsFor, countRescored, idsOf } from './scoring';

/** What a check the user starts would cost for them, in whole US cents. */
export interface CheckCost {
    /** Of one that scores only what is new to them. */
    cents: number;
    /** Of one that also scores again everything they could still be shown. */
    everythingAgainCents: number;
}

/**
 * About the most a check started now would cost for what is the user's: what waits for a score, and as many items as
 * a run takes from each feed of theirs that was never collected. What their other feeds have since is a day's worth at
 * most, and is the cent that any check is said to cost. What waits for other users is scored too, as the daily run
 * would have, and is not counted.
 */
export async function checkCost(database: Orm, username: string, now: Date): Promise<CheckCost> {
    const { follow, source } = schema;
    const [waiting, showable, uncollected] = await Promise.all([
        idsOf(database, username, isWaiting(database, username, now)),
        countRescored(database, { username, readingView: true }, now),
        database
            .select({ feeds: count() })
            .from(follow)
            .innerJoin(source, eq(source.id, follow.sourceId))
            .where(and(eq(follow.username, username), eq(follow.active, true), isNull(source.feedCollectedAt)))
            .get(),
    ]);
    const unseen = (uncollected?.feeds ?? 0) * MAX_PER_FEED;
    return {
        cents: Math.max(1, centsFor(waiting.length + unseen)),
        everythingAgainCents: Math.max(1, centsFor(showable + unseen)),
    };
}
