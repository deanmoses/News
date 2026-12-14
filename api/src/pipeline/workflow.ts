import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { type RunSummary, collect, picture, score } from './run';

/** What a run started by hand can be given: `npx wrangler workflows trigger news-pipeline '{"rescoreSources":["…"]}'`. */
const PARAMS = valibot.nullish(
    valibot.object({
        /** The names of sources whose items are all scored again, as after a change to the preferences. */
        rescoreSources: valibot.optional(valibot.array(valibot.string()), []),
    }),
    { rescoreSources: [] },
);

/**
 * The daily run, each stage a step that is tried again on its own when it fails, so a bad minute at one end does not
 * cost the rest. The cron trigger in api/wrangler.jsonc starts one; so does the command above.
 */
export class PipelineWorkflow extends WorkflowEntrypoint<Env> {
    override async run(event: Readonly<WorkflowEvent<unknown>>, step: WorkflowStep): Promise<RunSummary> {
        const { rescoreSources } = valibot.parse(PARAMS, event.payload);
        const collected = await step.do('fetch and store', async () => collect(this.env, new Date()));
        // Scoring catches a failed batch itself and leaves it for tomorrow. Whatever else goes wrong is tried once
        // more and no further, since every try can spend money.
        const scoring = await step.do('score', { retries: { limit: 1, delay: '1 minute' } }, async () =>
            score(this.env, { rescoreSources }),
        );
        const pictures = await step.do('pictures', async () => picture(this.env));
        const summary = { ...collected, ...scoring, ...pictures };
        console.log({ event: 'pipeline_run', ...summary });
        return summary;
    }
}
