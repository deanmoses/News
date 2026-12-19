import { API, AUTH_PREFIX, type AuthStatus, type Health } from '@news/shared';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
    inviteStatus,
    loginOptions,
    loginVerify,
    logout,
    userSession,
    registerOptions,
    registerVerify,
    requestSite,
    setsSession,
} from '../auth/passkeys';
import { tokenAccess } from '../auth/tokens';
import { SITE_HEADERS } from '../http/headers';
import { failure, json } from '../http/responses';
import { connections, disconnect, mcpRoutes } from './mcp';
import { closed, icon, loadTime, markItems, openItem, readingView, searchItems, unmarkItems } from './reading-view';
import { followPerson, people, whatWeRead } from './people';
import { ROOT_DOMAIN, rootDomain } from './root-domain';
import { rescoreCount, runNow, runs } from './runs';
import type { UserActor } from '../settings/changes';
import { allSources, settings, settingsChanges, settingsRoutes } from './settings';
import { accept, reject, start, trial, trialReadingView } from './trial';

/**
 * The bindings, the session a request under /api/ carries, the reading view when that session asked for it, the site a
 * passkey request comes from, which the origin check below leaves for its handlers, and who a request past login acts
 * for, which a change to the settings records.
 */
interface App {
    Bindings: Env;
    Variables: {
        session: Awaited<ReturnType<typeof userSession>>;
        early: Promise<Response> | null;
        site: URL;
        actor: UserActor;
    };
}

/**
 * Everything the Worker answers, which is every request to the site: api/wrangler.jsonc sends the app's files through
 * it too, so that plain HTTP is redirected and every response carries the site's headers. A handler that throws gets a
 * 500 with the error body and its detail in the log.
 */
export function createApp(): Hono<App> {
    const app = new Hono<App>();

    // The zone does not redirect plain HTTP, so this does, when deployed only: local development is HTTP, and is
    // what has local origins.
    app.use(async (context, next) => {
        const url = new URL(context.req.url);
        if (url.protocol === 'http:' && context.env.LOCAL_ORIGINS === '') {
            url.protocol = 'https:';
            return context.redirect(url.href, 308);
        }
        return next();
    });
    app.use(async (context, next) => {
        await next();
        for (const [name, value] of Object.entries(SITE_HEADERS)) {
            context.res.headers.set(name, value);
        }
        // The root domain is there to be fetched by Google, so it does not ask crawlers to stay away.
        if (new URL(context.req.url).hostname === ROOT_DOMAIN) {
            context.res.headers.delete('x-robots-tag');
        }
    });
    // Before every route, so that none of the site's is reachable at the other hostname.
    app.use(async (context, next) =>
        new URL(context.req.url).hostname === ROOT_DOMAIN ? rootDomain(context.req.raw, context.env) : next(),
    );
    // An answer under /api/ is one user's, and a 401 changes once they log in. Renewing the session here, where
    // every API request passes, keeps the user logged in on each device they keep using. The session is read once,
    // here, for everything after it: reading it asks the database whether it is still a user's.
    app.use('/api/*', async (context, next) => {
        // The clock moves on only while the Worker waits for something, as it does for the database.
        const began = Date.now();
        // The reading view is what a user waits for most, so it is read while the database is asked whether they are
        // still a user. It is dropped unless they are.
        let early: Promise<Response> | null = null;
        const session = await userSession(context.req.raw, context.env, (name) => {
            if (context.req.method !== 'GET' || context.req.path !== API.readingView) {
                return;
            }
            early = readingView(context.env, name);
            // Whoever answers with it hears of a failure. When it is dropped, nobody need.
            void Promise.allSettled([early]);
        });
        context.set('session', session);
        context.set('early', session === null ? null : early);
        await next();
        context.res.headers.set('server-timing', `worker;dur=${String(Date.now() - began)}`);
        if (!context.res.headers.has('cache-control')) {
            context.res.headers.set('cache-control', 'private, no-cache');
        }
        const renewal = session?.renewal ?? null;
        if (renewal !== null && !setsSession(context.res)) {
            context.res.headers.append('set-cookie', renewal);
        }
    });
    app.onError((error, context) => {
        if (error instanceof HTTPException) {
            return failure(error.status, error.message);
        }
        console.error({
            event: 'server_exception',
            path: context.req.path,
            error: String(error),
            stack: error.stack,
            cause: error.cause instanceof Error ? error.cause.stack : error.cause,
        });
        return failure(500, 'Server Error');
    });

    app.get(API.health, () => json({ ok: true } satisfies Health));

    // Login and invites, open to anyone. The endpoints take a passkey bound to the site's own origin, so each needs
    // the request to come from it.
    app.get(API.authStatus, (context) => json({ username: context.get('session')?.name ?? null } satisfies AuthStatus));
    app.post(`${AUTH_PREFIX}/*`, async (context, next) => {
        const site = requestSite(context.req.raw, context.env);
        if (site === null) {
            return failure(403, 'origin not allowed');
        }
        context.set('site', site);
        return next();
    });
    app.post(API.checkInvite, async (context) => inviteStatus(context.req.raw, context.env));
    app.post(API.registerOptions, async (context) =>
        registerOptions(context.req.raw, context.env, context.get('site')),
    );
    app.post(API.registerVerify, async (context) => registerVerify(context.req.raw, context.env, context.get('site')));
    app.post(API.loginOptions, async (context) => loginOptions(context.env, context.get('site')));
    app.post(API.loginVerify, async (context) => loginVerify(context.req.raw, context.env, context.get('site')));
    app.post(API.logout, () => logout());

    // Everything else under /api/ is the user's alone, reads included, whether they come as a browser with a session
    // or as something else with an access token (api/src/auth/tokens.ts). A browser's write also has to come from the
    // site's own pages: a browser names the page in Origin, and a page on another host of the domain sends the session
    // cookie whatever the cookie's SameSite says. A request with no Origin is a script's, whose cookie no page could
    // have attached. This comes after the routes above, which answer before it would run, and before every route it
    // guards, since Hono runs what matches in the order it was registered.
    app.use('/api/*', async (context, next) => {
        const isWrite = !['GET', 'HEAD'].includes(context.req.method);
        if (
            isWrite &&
            context.req.header('origin') !== undefined &&
            requestSite(context.req.raw, context.env) === null
        ) {
            return failure(403, 'origin not allowed');
        }
        const session = context.get('session');
        if (session !== null) {
            context.set('actor', { username: session.name, via: 'session' });
            return next();
        }
        // Anything that is not a browser comes with an access token in place of a session.
        const token = await tokenAccess(context.req.raw, context.env);
        if (token === null) {
            return failure(401, 'Unauthorized');
        }
        context.set('actor', { username: token.name, via: 'token', tokenName: token.tokenName });
        return isWrite && token.scope !== 'full' ? failure(403, 'This token only reads') : next();
    });

    app.get(
        API.readingView,
        async (context) => context.get('early') ?? readingView(context.env, context.get('actor').username),
    );
    app.post(API.loadTime, async (context) => loadTime(context.req.raw));
    app.get(API.closed, async (context) =>
        closed(
            context.env,
            context.get('actor').username,
            context.req.query('state'),
            context.req.query('tab'),
            context.req.query('before'),
        ),
    );
    app.get(API.search, async (context) =>
        searchItems(context.env, context.get('actor').username, context.req.query('q')),
    );
    app.put(API.itemState, async (context) => markItems(context.req.raw, context.env, context.get('actor').username));
    app.delete(API.itemState, async (context) =>
        unmarkItems(context.req.raw, context.env, context.get('actor').username),
    );
    app.post(API.itemOpens, async (context) => openItem(context.req.raw, context.env, context.get('actor').username));
    app.get(API.people, async (context) => people(context.env, context.get('actor').username));
    app.put(`${API.people}/:name/following`, async (context) =>
        followPerson(context.env, context.get('actor').username, context.req.param('name'), true),
    );
    app.delete(`${API.people}/:name/following`, async (context) =>
        followPerson(context.env, context.get('actor').username, context.req.param('name'), false),
    );
    app.get(API.whatWeRead, async (context) =>
        whatWeRead(context.env, context.get('actor').username, context.req.query('from')),
    );
    app.get(API.sources, async (context) => allSources(context.env, context.get('actor').username));
    app.get(`${API.icon}/:host`, async (context) => icon(context.env, context.req.param('host')));
    app.get(API.runs, async (context) => runs(context.env, context.get('actor').username));
    app.post(API.runs, async (context) => runNow(context.req.raw, context.env, context.get('actor').username));
    app.get(API.rescore, async (context) =>
        rescoreCount(
            context.env,
            context.get('actor').username,
            context.req.query('scope'),
            context.req.query('sources'),
        ),
    );
    app.get(API.settings, async (context) => settings(context.env, context.get('actor').username));
    app.get(API.settingsChanges, async (context) =>
        settingsChanges(context.env, context.get('actor').username, context.req.query('before')),
    );
    for (const { method, path, handle } of settingsRoutes()) {
        app.on(method, path, async (context) =>
            handle(context.req.raw, context.env, context.get('actor'), context.req.param('id')),
        );
    }

    app.post(API.trial, async (context) => start(context.req.raw, context.env, context.get('actor').username));
    app.get(API.trial, async (context) => trial(context.env, context.get('actor').username));
    app.get(API.trialReadingView, async (context) => trialReadingView(context.env, context.get('actor').username));
    app.post(API.trialAccept, async (context) => accept(context.env, context.get('actor')));
    app.delete(API.trial, async (context) => reject(context.env, context.get('actor').username));

    app.get(API.connections, async (context) =>
        connections(context.req.raw, context.env, context.get('actor').username),
    );
    app.delete(`${API.connections}/:id`, async (context) =>
        disconnect(context.req.raw, context.env, context.get('actor').username, context.req.param('id')),
    );

    app.all('/api/*', () => failure(404, 'Not Found'));
    // Apps such as Claude, which sign in on a page of their own (.claude/rules/mcp.md).
    app.route('/', mcpRoutes());
    // The app's files, and its index.html for a path the app routes in the browser. They hold nothing of the user's:
    // the app loads everything it shows from the API. A response from a binding has headers that cannot be changed,
    // so it is copied for the site's headers to go on.
    app.all('*', async (context) => {
        const response = await context.env.ASSETS.fetch(context.req.raw);
        const copy = new Response(response.body, response);
        // What is under this path is named by its content, so a browser may keep it for good and never ask again, as
        // Firefox otherwise does of every file on each refresh. A name that is gone is answered with index.html.
        const isPage = response.headers.get('content-type')?.startsWith('text/html') === true;
        if (context.req.path.startsWith('/_app/immutable/') && response.ok && !isPage) {
            copy.headers.set('cache-control', 'public, max-age=31536000, immutable');
        }
        return copy;
    });
    return app;
}
