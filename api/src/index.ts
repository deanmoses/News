import { runPipeline } from './pipeline/run';
import { createApp } from './routes/app';

const app = createApp();

export default {
    fetch: app.fetch,
    // The daily run. It is awaited, so the run's failure is the handler's, and one log line says what the run did.
    async scheduled(_controller, env) {
        console.log({ event: 'pipeline_run', ...(await runPipeline(env)) });
    },
} satisfies ExportedHandler<Env>;
