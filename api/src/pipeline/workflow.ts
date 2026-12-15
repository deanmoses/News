import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { orm } from '../db';
import { backUpSettings } from './backup';
import { type RunSummary, collect, group, linkToApple, picture, score } from './run';
import { recordEnd, recordStart } from './runs';

/**
 * What a run can be given, by `POST /api/runs` or by hand: `npx wrangler workflows trigger news-pipeline
 * '{"rescoreSources":["…"]}'`, or `'{"rescoreReadingView":true}'`, or `'{"group":true}'`.
 */
const PARAMS = valibot.nullish(
    valibot.object({
        /** The names of sources whose items are all scored again, as after a change to their stance. */
        rescoreSources: valibot.optional(valibot.array(valibot.string()), []),
        /**
         * Whether everything the reading view could still show is scored again, as after a change to the preferences.
         */
        rescoreReadingView: valibot.optional(valibot.boolean(), false),
        /** Whether to look for repeats even when the run scores nothing. */
        group: valibot.optional(valibot.boolean(), false),
    }),
    { rescoreSources: [], rescoreReadingView: false, group: false },
);
/**
 * The daily run, each stage a step that is tried again on its own when it fails, so a bad minute at one end does not
 * cost the rest. The cron trigger in api/wrangler.jsonc starts one; so do the status page and the command above. Its
 * row in `run` says how it ended, whichever way that was.
 */
export class PipelineWorkflow extends WorkflowEntrypoint<Env> {
    override async run(event: Readonly<WorkflowEvent<unknown>>, step: WorkflowStep): Promise<RunSummary> {
        const { rescoreSources, rescoreReadingView, group: isGroupAsked } = valibot.parse(PARAMS, event.payload);
        await step.do('record the start', async () => recordStart(this.env, event.instanceId, new Date()));
        const done: Partial<RunSummary> = {};
        try {
            const collected = await step.do('fetch and store', async () => collect(this.env, new Date()));
            Object.assign(done, collected);
            // Scoring catches a failed request itself and leaves its items for tomorrow. Whatever else goes wrong is
            // tried once more and no further, since every try can spend money.
            const scoring = await step.do('score', { retries: { limit: 1, delay: '1 minute' } }, async () =>
                score(this.env, { rescoreSources, rescoreReadingView }),
            );
            Object.assign(done, scoring);
            // Grouping keeps a failed request to itself as scoring does, and is tried again as sparingly.
            const grouping = await step.do('group', { retries: { limit: 1, delay: '1 minute' } }, async () =>
                group(this.env, scoring, { group: isGroupAsked }),
            );
            Object.assign(done, grouping);
            // Apple not answering leaves its episodes for the next run rather than failing this one.
            const apple = await step.do('apple podcasts', async () => linkToApple(this.env));
            Object.assign(done, apple);
            const pictures = await step.do('pictures', async () => picture(this.env));
            const summary = { ...collected, ...scoring, ...grouping, ...apple, ...pictures };
            // Last, so that trouble with the bucket costs nothing else, and fails the run so the status page says so.
            const backup = await step.do('back up the settings', async () => backUpSettings(this.env, new Date()));
            await step.do('record the end', async () => recordEnd(orm(this.env.DB), event.instanceId, summary, null));
            console.log({ event: 'pipeline_run', ...summary, ...backup });
            return summary;
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            await step.do('record the failure', async () =>
                recordEnd(orm(this.env.DB), event.instanceId, done, reason),
            );
            throw error;
        }
    }
}
