import { type Orm, schema } from '../db';
import { SCORING_MODEL } from '../pipeline/score';
import { type Plan, type Store, idsOf, rescored } from '../pipeline/scoring';
import { scoringPreferences } from '../settings/scoring';
import { underTrial } from './proposal';

/**
 * What a trial scores, under its proposal: what the reading view could show, which is every item young enough to make
 * the cut that the user has not closed, as a rescore of the reading view scores.
 *
 * @param now - The moment of the scoring.
 */
export async function planTrial(database: Orm, trialId: number, now: Date): Promise<Plan> {
    const under = await underTrial(database, trialId);
    if (under === null) {
        throw new Error('The trial is no longer there');
    }
    const { username } = under;
    return {
        username,
        ids: await idsOf(database, username, rescored(database, { username, readingView: true }, now)),
        preferences: scoringPreferences(under.settings),
        now: now.toISOString(),
    };
}

/** Stores a judgment as the trial's own, which changes no live score. */
export function trialStore(database: Orm, trialId: number): Store {
    const { trialScore } = schema;
    return async ({ id, ...judgment }) => {
        const judged = { ...judgment, model: SCORING_MODEL };
        await database
            .insert(trialScore)
            .values({ ...judged, trialId, itemId: id })
            .onConflictDoUpdate({
                target: [trialScore.trialId, trialScore.itemId],
                set: { ...judged, updatedAt: schema.NOW },
            });
    };
}
