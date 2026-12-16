import { startScheduledRun } from './pipeline/runs';
import { createApp } from './routes/app';

export { PipelineWorkflow } from './pipeline/workflow';
export { TrialWorkflow } from './trial/workflow';

const app = createApp();

export default {
    fetch: app.fetch,
    // The cron trigger in wrangler.jsonc. The run itself is the Workflow's, which outlives this call.
    async scheduled(controller, env) {
        const id = await startScheduledRun(env, controller.cron);
        if (id !== null) {
            console.log({ event: 'pipeline_started', id });
        }
    },
} satisfies ExportedHandler<Env>;
