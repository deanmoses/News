import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { DAILY_SCORING, TRIAL_SCORING } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../db';
import { model } from '../pipeline/run';
import type { ScoringOutcome } from '../pipeline/scoring';
import { scoreTrial } from './score';
import { recordEnd } from './trial';

const PARAMS = valibot.object({ trialId: valibot.number(), scoring: valibot.optional(TRIAL_SCORING, DAILY_SCORING) });

/**
 * Scores a trial, which takes longer than a request may. It is apart from the daily run so that a trial is not a run:
 * it is not on the status page and does not bear on the pipeline's health. The trial's row says how it ended.
 */
export class TrialWorkflow extends WorkflowEntrypoint<Env> {
    override async run(event: Readonly<WorkflowEvent<unknown>>, step: WorkflowStep): Promise<ScoringOutcome> {
        const { trialId, scoring } = valibot.parse(PARAMS, event.payload);
        try {
            // Scoring keeps a failed request to itself. Whatever else goes wrong is tried once more and no further,
            // since every try can spend money.
            const outcome = await step.do('score', { retries: { limit: 1, delay: '1 minute' } }, async () =>
                scoreTrial(orm(this.env.DB), model(this.env), trialId, new Date(), scoring),
            );
            const error = outcome.scored > 0 ? null : (outcome.stopped[0] ?? 'There was nothing to score');
            await step.do('record the end', async () =>
                recordEnd(orm(this.env.DB), trialId, { ...outcome, scoring }, error),
            );
            return outcome;
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            await step.do('record the failure', async () => recordEnd(orm(this.env.DB), trialId, null, reason));
            throw error;
        }
    }
}
