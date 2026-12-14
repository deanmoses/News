import { createApp } from './routes/app';

export { PipelineWorkflow } from './pipeline/workflow';

const app = createApp();

export default {
    fetch: app.fetch,
    // The cron trigger in wrangler.jsonc. The run itself is the Workflow's, which outlives this call.
    async scheduled(_controller, env) {
        const run = await env.PIPELINE.create();
        console.log({ event: 'pipeline_started', id: run.id });
    },
} satisfies ExportedHandler<Env>;
