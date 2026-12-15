import type Anthropic from '@anthropic-ai/sdk';
import { sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { chunks } from '../pipeline/pool';
import { SCORING_MODEL } from '../pipeline/score';
import {
    ROWS_PER_INSERT,
    type ScoringOutcome,
    idsOf,
    judgeOf,
    rescored,
    scorable,
    scoreEach,
} from '../pipeline/scoring';
import { scoringPreferences } from '../settings/scoring';
import { underTrial } from './proposal';

/** A trial's reader and the preferences it proposes. */
async function proposedBy(
    database: Orm,
    trialId: number,
): Promise<NonNullable<Awaited<ReturnType<typeof underTrial>>>> {
    const under = await underTrial(database, trialId);
    if (under === null) {
        throw new Error('The trial is no longer there');
    }
    return under;
}

/**
 * The items a trial scores: what the reading view could show, which is every item young enough to make the cut that the
 * reader has not closed, as a rescore of the reading view scores.
 *
 * @param now - The moment of the scoring.
 */
export async function toScoreInTrial(database: Orm, trialId: number, now: Date): Promise<string[]> {
    const { reader } = await proposedBy(database, trialId);
    return idsOf(database, rescored({ readingView: reader }, now));
}

/**
 * Scores the items of `ids` under a trial's proposal. The scores are the trial's own and change no live one.
 *
 * @param now - The moment of the scoring.
 */
export async function scoreTrial(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    trialId: number,
    now: Date,
    ids: readonly string[],
): Promise<ScoringOutcome> {
    const { trialScore } = schema;
    const under = await proposedBy(database, trialId);
    const items = await scorable(database, ids);
    return scoreEach(client, judgeOf(scoringPreferences(under.settings), now), items, async (scores) => {
        let stored = 0;
        for (const rows of chunks(scores, ROWS_PER_INSERT)) {
            const inserted = await database
                .insert(trialScore)
                .values(rows.map(({ id, ...judgment }) => ({ ...judgment, trialId, itemId: id, model: SCORING_MODEL })))
                .onConflictDoUpdate({
                    target: [trialScore.trialId, trialScore.itemId],
                    set: {
                        score: sql`excluded.score`,
                        category: sql`excluded.category`,
                        topic: sql`excluded.topic`,
                        reason: sql`excluded.reason`,
                        form: sql`excluded.form`,
                        likes: sql`excluded.likes`,
                        dislikes: sql`excluded.dislikes`,
                        model: sql`excluded.model`,
                        updatedAt: schema.NOW,
                    },
                })
                .returning({ itemId: trialScore.itemId });
            stored += inserted.length;
        }
        return stored;
    });
}
