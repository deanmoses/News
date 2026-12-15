import type Anthropic from '@anthropic-ai/sdk';
import { DAILY_SCORING, TRIAL_PROPOSAL, type TrialScoring } from '@news/shared';
import { eq, sql } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, schema } from '../db';
import { chunks } from '../pipeline/pool';
import { scoringPrompt, scoringPromptAlone } from '../pipeline/prompt';
import { SCORING_MODEL } from '../pipeline/score';
import { type ScoringOutcome, judge, rescored, scorable } from '../pipeline/scoring';
import { readSettings } from '../settings/read';
import { scoringPreferences } from '../settings/scoring';
import { proposed } from './proposal';

/** Rows per insert. D1 takes at most 100 bound values in a statement. */
const ROWS_PER_INSERT = 10;

/**
 * Scores what the reading view could show under a trial's proposal: every item young enough to make the cut that the
 * reader has not closed, which is what a rescore of the reading view scores. The scores are the trial's own and change
 * no live one.
 *
 * @param now - The moment of the scoring.
 * @param scoring - Each item alone, as the daily run scores, or in batches under the prompt for those.
 */
export async function scoreTrial(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    trialId: number,
    now: Date,
    scoring: TrialScoring = DAILY_SCORING,
): Promise<ScoringOutcome> {
    const { trial, trialScore } = schema;
    const row = await database
        .select({ reader: trial.username, proposal: trial.proposal })
        .from(trial)
        .where(eq(trial.id, trialId))
        .get();
    if (row === undefined) {
        throw new Error('The trial is no longer there');
    }
    const proposal = valibot.parse(valibot.pipe(valibot.string(), valibot.parseJson(), TRIAL_PROPOSAL), row.proposal);
    const preferences = scoringPreferences(proposed(await readSettings(database, row.reader), proposal));
    const alone = scoring === 'single';
    const today = now.toISOString().slice(0, 10);
    const system = alone ? scoringPromptAlone(preferences, today) : scoringPrompt(preferences, today);
    const items = await scorable(database, rescored({ readingView: row.reader }, now));
    return judge(
        client,
        system,
        items,
        async (scores) => {
            let stored = 0;
            for (const rows of chunks(scores, ROWS_PER_INSERT)) {
                const inserted = await database
                    .insert(trialScore)
                    .values(
                        rows.map(({ id, ...judgment }) => ({ ...judgment, trialId, itemId: id, model: SCORING_MODEL })),
                    )
                    .onConflictDoUpdate({
                        target: [trialScore.trialId, trialScore.itemId],
                        set: {
                            score: sql`excluded.score`,
                            category: sql`excluded.category`,
                            topic: sql`excluded.topic`,
                            reason: sql`excluded.reason`,
                            duplicateOf: sql`excluded.duplicate_of`,
                            model: sql`excluded.model`,
                            updatedAt: schema.NOW,
                        },
                    })
                    .returning({ itemId: trialScore.itemId });
                stored += inserted.length;
            }
            return stored;
        },
        alone,
    );
}
