import { createApp } from './routes/app';

const app = createApp();

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
