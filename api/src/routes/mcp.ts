import { AUTHORIZE_PATH, type Connections, MCP_PATH } from '@news/shared';
import { originValidationResponse } from '@modelcontextprotocol/server';
import { type Context, Hono } from 'hono';
import { failure, json } from '../http/responses';
import { askApproval, decideApproval } from '../mcp/approve';
import { endConnection, readConnections } from '../mcp/connections';
import { oauth } from '../mcp/oauth';

/** The hosts whose pages may call the MCP endpoint, for the few apps that call it from a page. Most send no Origin. */
const CLIENT_HOSTS = ['claude.ai', 'claude.com'];

/** Hono passes on the runtime's own context and types it with only some of its fields. */
function isRuntimeContext(context: object): context is ExecutionContext {
    return 'waitUntil' in context;
}

function runtimeContext({ executionCtx }: Context<{ Bindings: Env }>): ExecutionContext {
    if (!isRuntimeContext(executionCtx)) {
        throw new Error('The request came without its context');
    }
    return executionCtx;
}

/** The MCP endpoint and what connecting an app to it takes. None is under /api/, whose login is the site's own. */
export function mcpRoutes(): Hono<{ Bindings: Env }> {
    const app = new Hono<{ Bindings: Env }>();

    app.all(MCP_PATH, async (context) => {
        const { env, req } = context;
        const own = [env.SITE_ORIGIN, ...env.LOCAL_ORIGINS.split(',').filter((origin) => origin !== '')];
        const refusal = originValidationResponse(req.raw, [
            ...CLIENT_HOSTS,
            ...own.map((origin) => new URL(origin).hostname),
        ]);
        if (refusal !== undefined) {
            console.warn({ event: 'mcp_origin_refused', origin: req.header('origin') });
            return refusal;
        }
        return oauth(req.raw, env).resource.fetch(req.raw, env, runtimeContext(context));
    });
    app.get(AUTHORIZE_PATH, async (context) => askApproval(context.req.raw, context.env));
    app.post(AUTHORIZE_PATH, async (context) => decideApproval(context.req.raw, context.env));

    // How an app finds its way from the endpoint to the approval page.
    app.all('/.well-known/oauth-protected-resource/*', async (context) =>
        oauth(context.req.raw, context.env).resource.fetch(context.req.raw, context.env, runtimeContext(context)),
    );
    app.all('/.well-known/oauth-authorization-server', async (context) =>
        oauth(context.req.raw, context.env).authorization.fetch(context.req.raw, context.env, runtimeContext(context)),
    );
    app.all('/oauth/token', async (context) =>
        oauth(context.req.raw, context.env).authorization.fetch(context.req.raw, context.env, runtimeContext(context)),
    );
    // An app looking for what is not here must hear so, where any other path would answer the site's own index.html.
    app.all('/.well-known/*', () => failure(404, 'Not Found'));
    app.all('/oauth/*', () => failure(404, 'Not Found'));
    return app;
}

export async function connections(request: Request, env: Env, username: string): Promise<Response> {
    return json({ connections: await readConnections(request, env, username) } satisfies Connections);
}

export async function disconnect(request: Request, env: Env, username: string, id: string): Promise<Response> {
    return (await endConnection(request, env, username, id))
        ? new Response(null, { status: 204 })
        : failure(404, 'No such connection');
}
