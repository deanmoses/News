import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { orm } from '../db';
import { faultOf } from '../pipeline/fault';
import { model } from '../pipeline/run';
import { type ScoringOutcome, inSteps, scoreAll } from '../pipeline/scoring';
import { planTrial, trialStore } from './score';
import { recordEnd } from './trial';

const PARAMS = valibot.object({ trialId: valibot.number() });

/**
 * Scores a trial, which takes longer than a request may. It is apart from the daily run so that a trial is not a run:
 * it is not on the status page and does not bear on the pipeline's health. The trial's row says how it ended.
 */
export class TrialWorkflow extends WorkflowEntrypoint<Env> {
    override async run(event: Readonly<WorkflowEvent<unknown>>, step: WorkflowStep): Promise<ScoringOutcome> {
        const { trialId } = valibot.parse(PARAMS, event.payload);
        try {
            const plan = await step.do('choose what to score', async () =>
                planTrial(orm(this.env.DB), trialId, new Date()),
            );
            const database = orm(this.env.DB);
            const store = trialStore(database, trialId);
            const outcome = await scoreAll(database, model(this.env), plan, store, inSteps(step));
            const error = outcome.scored > 0 ? null : (outcome.stopped[0] ?? 'There was nothing to score');
            await step.do('record the end', async () => recordEnd(orm(this.env.DB), trialId, outcome, error));
            return outcome;
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            console.error({ event: 'trial_failed', error: faultOf(error) });
            await step.do('record the failure', async () => recordEnd(orm(this.env.DB), trialId, null, reason));
            throw error;
        }
    }
}
