import {
    AuthorizationError,
    CimdFetchError,
    type ConsentDescription,
    type OAuthHelpers,
} from '@cloudflare/workers-oauth-provider';
import { TOKEN_SCOPE } from '@news/shared';
import { html } from 'hono/html';
import * as valibot from 'valibot';
import { userSession, requestSite } from '../auth/passkeys';
import { type ConnectionProps, oauthHelpers, scopesOf } from './oauth';

// The approval page: an app being connected sends the user here, and what they decide sends them back to it. The
// Worker writes the page itself, with no script in it. The library keeps the app's request on the server between
// showing the page and the answer, and ties the form to the browser that was shown it, so it can be neither forged nor
// framed.

/** Longest name of an app kept with what it did. The app chose the name. */
const APP_NAME_LENGTH = 60;

const DECISION = valibot.object({
    handle: valibot.string(),
    decision: valibot.picklist(['approve', 'deny']),
    access: TOKEN_SCOPE,
});

/**
 * Shows the page. A user who is not logged in goes to the login page first, which sends them back. So does one who
 * is: the session cookie is not sent with a request that came from another site, so the login page finds them logged
 * in and returns them at once.
 */
export async function askApproval(request: Request, env: Env): Promise<Response> {
    return explained(async () => {
        const helpers = oauthHelpers(request, env);
        const asked = await helpers.parseAuthRequest(request);
        const session = await userSession(request, env);
        if (session === null) {
            const { pathname, search } = new URL(request.url);
            return redirect(`/login?next=${encodeURIComponent(`${pathname}${search}`)}`);
        }
        const described = await helpers.describeConsent(asked);
        const { handle, headers } = await helpers.beginConsent(asked);
        return page(200, approvalForm(described, session.name, handle), headers);
    });
}

/** Takes the user's decision and sends them back to the app with it. */
export async function decideApproval(request: Request, env: Env): Promise<Response> {
    if (requestSite(request, env) === null) {
        return page(403, html`<p>This form came from another site.</p>`);
    }
    const session = await userSession(request, env);
    if (session === null) {
        return page(401, html`<p>You are no longer logged in. Go back to the app and connect again.</p>`);
    }
    const form = valibot.safeParse(DECISION, Object.fromEntries(await request.formData()));
    if (!form.success) {
        return page(400, html`<p>That form was not filled in. Go back to the app and connect again.</p>`);
    }
    const { handle, decision, access } = form.output;
    return explained(async () => {
        const helpers = oauthHelpers(request, env);
        if (decision === 'deny') {
            const denied = await helpers.denyConsent(request, handle);
            return new Response(null, { status: 302, headers: denied.headers });
        }
        const approved = await helpers.approveConsent(request, handle, { scope: scopesOf(access) });
        const app = await appName(helpers, approved.request.clientId);
        const props: ConnectionProps = { app };
        const { redirectTo } = await helpers.completeAuthorization({
            request: approved.request,
            userId: session.name,
            scope: approved.request.scope,
            props,
            // The same again, where the list of connections can read it: props are sealed with the app's own token.
            metadata: props,
            // Connecting an app again ends its connection before, which removing it in Claude was seen to leave behind.
            // The library would keep both, since every copy of an app has the one id: so a user who connects two
            // accounts of the same app keeps only the latest.
            revokeExistingGrants: true,
        });
        console.info({ event: 'mcp_connected', username: session.name, app, access });
        approved.headers.set('location', redirectTo);
        return new Response(null, { status: 302, headers: approved.headers });
    });
}

async function appName(helpers: OAuthHelpers, clientId: string): Promise<string> {
    const client = await helpers.lookupClient(clientId);
    const name = client?.clientName?.trim().slice(0, APP_NAME_LENGTH) ?? '';
    return name === '' ? new URL(clientId).hostname : name;
}

/**
 * What `step` answers, or what stopped it. The library says when it is safe to send an error back to the app, which is
 * once the app and its address have been checked; any other is told to the user here.
 */
async function explained(step: () => Promise<Response>): Promise<Response> {
    try {
        return await step();
    } catch (error) {
        if (error instanceof AuthorizationError) {
            return error.redirectTo === undefined
                ? page(
                      400,
                      html`<p>${error.description}</p>
                          <p>Go back to the app and connect again.</p>`,
                  )
                : redirect(error.redirectTo);
        }
        if (error instanceof CimdFetchError) {
            console.warn({ event: 'mcp_app_unverified', error: String(error) });
            return page(400, html`<p>The app asking to connect could not be verified.</p>`);
        }
        throw error;
    }
}

function redirect(location: string): Response {
    return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } });
}

/** Everything in `app` may have been chosen by the app, and the template escapes it. */
function approvalForm(app: ConsentDescription, username: string, handle: string): ReturnType<typeof html> {
    const from = app.clientDomain === undefined ? '' : html`, from <strong>${app.clientDomain}</strong>,`;
    return html`<h2>Connect ${app.clientName}?</h2>
        <p>${app.clientName}${from} will be able to use Mo News as <strong>${username}</strong>.</p>
        ${caution(app)}
        <form method="post">
            <input type="hidden" name="handle" value="${handle}" />
            <label>
                <input type="radio" name="access" value="full" checked />
                <span
                    >Read and make changes<small
                        >Can change your sources, your preferences and who you follow when you ask</small
                    ></span
                >
            </label>
            <label>
                <input type="radio" name="access" value="read" />
                <span>Only read<small>Can look, but change nothing</small></span>
            </label>
            <div class="buttons">
                <button name="decision" value="deny">Cancel</button>
                <button name="decision" value="approve" class="approve">Connect</button>
            </div>
        </form>`;
}

/** What the user should know before saying yes: nothing, when access goes to the very site that vouches for the app. */
function caution(app: ConsentDescription): ReturnType<typeof html> | '' {
    if (app.clientDomain === app.redirectHost) {
        return '';
    }
    const unnamed = app.clientDomain === undefined ? 'Nothing vouches for its name. ' : '';
    return app.redirectIsLoopback
        ? html`<p class="note">
              ${unnamed}Access goes to a program on this computer (<strong>${app.redirectHost}</strong>). Continue only
              if you just started connecting it yourself.
          </p>`
        : html`<p class="note">
              ${unnamed}Access goes to <strong>${app.redirectHost}</strong>. Continue only if you know that site.
          </p>`;
}

/**
 * The page around `content`, kept by no cache. It is drawn to match the login page, which the user often comes from:
 * the colours are web/src/app.css's, and the name and where it stands are web/src/lib/auth/'s.
 */
async function page(status: number, content: ReturnType<typeof html>, headers = new Headers()): Promise<Response> {
    headers.set('content-type', 'text/html; charset=utf-8');
    headers.set('cache-control', 'no-store');
    const body = await html`<!doctype html>
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1" />
                <title>Mo News</title>
                <style>
                    :root {
                        color-scheme: light dark;
                        --bg: light-dark(#faf9f6, #1c1c1e);
                        --fg: light-dark(#1c1c1e, #f2f2f7);
                        --mut: light-dark(#6e6e73, #98989d);
                        --line: light-dark(#e3e1dc, #38383a);
                        --card: light-dark(#ffffff, #2c2c2e);
                        --tile: light-dark(#ece9e2, #343436);
                        --hover: light-dark(rgb(0 0 0 / 6%), rgb(255 255 255 / 8%));
                    }
                    * {
                        box-sizing: border-box;
                    }
                    body {
                        margin: 0;
                        background: var(--bg);
                        color: var(--fg);
                        font:
                            1.0625rem / 1.5 ui-serif,
                            'Iowan Old Style',
                            Charter,
                            Georgia,
                            serif;
                        overflow-wrap: anywhere;
                    }
                    main {
                        display: grid;
                        gap: 16px;
                        max-width: 28rem;
                        margin: 0 auto;
                        padding: 26dvh 24px 24px;
                        text-align: center;
                    }
                    /* Keeps the buttons in sight on a small phone, or one on its side. */
                    @media (max-height: 780px) {
                        main {
                            padding-top: 6dvh;
                        }
                    }
                    h1 {
                        display: flex;
                        justify-self: center;
                        margin: 0 0 8px;
                        font-size: clamp(2.75rem, 14vw, 4.5rem);
                        font-weight: 500;
                        line-height: 1.333;
                        white-space: nowrap;
                    }
                    h1 img {
                        display: block;
                        width: 1.333em;
                        height: 1.333em;
                    }
                    h1 span {
                        padding: 0 0.28em 0 0.11em;
                        background: #1a2740;
                        color: #ddd5c3;
                    }
                    h2 {
                        margin: 0;
                        font-size: 1.375rem;
                        line-height: 1.3;
                    }
                    p,
                    small {
                        margin: 0;
                        text-wrap: balance;
                    }
                    .note {
                        padding: 12px 16px;
                        border-radius: 12px;
                        background: var(--tile);
                        font-size: 0.9375rem;
                        text-align: left;
                    }
                    form {
                        display: grid;
                        gap: 10px;
                        margin-top: 4px;
                    }
                    label {
                        display: flex;
                        gap: 14px;
                        align-items: center;
                        padding: 12px 16px;
                        border: 1px solid var(--line);
                        border-radius: 12px;
                        background: var(--card);
                        text-align: left;
                        cursor: pointer;
                    }
                    label:has(:checked) {
                        border-color: var(--fg);
                    }
                    label:has(:focus-visible) {
                        outline: 2px solid var(--fg);
                        outline-offset: 2px;
                    }
                    input {
                        flex: none;
                        width: 18px;
                        height: 18px;
                        margin: 0;
                        outline: none;
                        accent-color: var(--fg);
                    }
                    small {
                        display: block;
                        color: var(--mut);
                        font-size: 0.9375rem;
                        line-height: 1.4;
                    }
                    .buttons {
                        display: flex;
                        gap: 12px;
                        margin-top: 10px;
                    }
                    button {
                        flex: 1;
                        padding: 12px 24px;
                        border: 1px solid transparent;
                        border-radius: 999px;
                        background: none;
                        color: var(--mut);
                        font: inherit;
                        cursor: pointer;
                    }
                    .approve {
                        background: var(--fg);
                        color: var(--bg);
                        font-weight: 600;
                    }
                    button:active {
                        opacity: 0.65;
                    }
                    @media (hover: hover) {
                        button:hover {
                            background: var(--hover);
                        }
                        .approve:hover {
                            background: var(--fg);
                            opacity: 0.85;
                        }
                    }
                </style>
            </head>
            <body>
                <main>
                    <h1 aria-label="Mo News"><img alt="" src="/icon.svg" /><span aria-hidden="true">o News</span></h1>
                    ${content}
                </main>
            </body>
        </html>`;
    return new Response(body, { status, headers });
}
