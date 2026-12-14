import type { Health } from '@news/shared';
import { Hono } from 'hono';

type App = Hono<{ Bindings: Env }>;

function createApp(): App {
    const app: App = new Hono();
    app.get('/api/health', (context) => context.json({ ok: true } satisfies Health));
    return app;
}

const app = createApp();

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
