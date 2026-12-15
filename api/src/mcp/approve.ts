import {
    AuthorizationError,
    CimdFetchError,
    type ConsentDescription,
    type OAuthHelpers,
} from '@cloudflare/workers-oauth-provider';
import { TOKEN_SCOPE } from '@news/shared';
import { html } from 'hono/html';
import * as valibot from 'valibot';
import { readerSession, requestSite } from '../auth/passkeys';
import { type ConnectionProps, oauthHelpers, scopesOf } from './oauth';

// The approval page: an app being connected sends the reader here, and what they decide sends them back to it. The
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
 * Shows the page. A reader who is not logged in goes to the login page first, which sends them back. So does one who
 * is: the session cookie is not sent with a request that came from another site, so the login page finds them logged
 * in and returns them at once.
 */
export async function askApproval(request: Request, env: Env): Promise<Response> {
    return explained(async () => {
        const helpers = oauthHelpers(request, env);
        const asked = await helpers.parseAuthRequest(request);
        const session = await readerSession(request, env);
        if (session === null) {
            const { pathname, search } = new URL(request.url);
            return redirect(`/login?next=${encodeURIComponent(`${pathname}${search}`)}`);
        }
        const described = await helpers.describeConsent(asked);
        const { handle, headers } = await helpers.beginConsent(asked);
        return page(200, approvalForm(described, session.name, handle), headers);
    });
}

/** Takes the reader's decision and sends them back to the app with it. */
export async function decideApproval(request: Request, env: Env): Promise<Response> {
    if (requestSite(request, env) === null) {
        return page(403, html`<p>This form came from another site.</p>`);
    }
    const session = await readerSession(request, env);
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
            // The library would keep both, since every copy of an app has the one id: so a reader who connects two
            // accounts of the same app keeps only the latest.
            revokeExistingGrants: true,
        });
        console.info({ event: 'mcp_connected', reader: session.name, app, access });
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
 * once the app and its address have been checked; any other is told to the reader here.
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
function approvalForm(app: ConsentDescription, reader: string, handle: string): ReturnType<typeof html> {
    return html`<h1>Connect ${app.clientName}?</h1>
        <p>It will act as <strong>${reader}</strong> in Mo News.</p>
        <p>
            ${
                app.clientDomain === undefined
                    ? 'Nothing vouches for its name.'
                    : html`It is published by <strong>${app.clientDomain}</strong>.`
            }
            Access goes to <strong>${app.redirectHost}</strong>.
        </p>
        ${
            app.redirectIsLoopback
                ? html`<p class="warning">
                      That is a program on this computer. Continue only if you just started connecting it yourself.
                  </p>`
                : ''
        }
        <form method="post">
            <input type="hidden" name="handle" value="${handle}" />
            <label><input type="radio" name="access" value="full" checked /> Read, and make changes I ask for</label>
            <label><input type="radio" name="access" value="read" /> Only read</label>
            <div>
                <button name="decision" value="deny">Cancel</button>
                <button name="decision" value="approve" class="approve">Connect</button>
            </div>
        </form>`;
}

/** The page around `content`, in the colours of the app's own (web/src/app.css), and kept by no cache. */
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
                        --mut: light-dark(#6e6e73, #98989d);
                    }
                    body {
                        display: grid;
                        align-content: center;
                        min-height: 100dvh;
                        max-width: 26rem;
                        box-sizing: border-box;
                        margin: 0 auto;
                        padding: 24px;
                        background: light-dark(#faf9f6, #1c1c1e);
                        color: light-dark(#1c1c1e, #f2f2f7);
                        font:
                            1.0625rem / 1.5 ui-serif,
                            'Iowan Old Style',
                            Charter,
                            Georgia,
                            serif;
                        overflow-wrap: anywhere;
                    }
                    h1 {
                        margin: 0 0 8px;
                        font-size: 1.375rem;
                    }
                    p {
                        margin: 8px 0;
                    }
                    .warning {
                        color: light-dark(#c0392b, #e05a4a);
                    }
                    form,
                    label,
                    div {
                        display: flex;
                        gap: 12px;
                    }
                    form {
                        flex-direction: column;
                        margin-top: 16px;
                    }
                    div {
                        margin-top: 12px;
                    }
                    button {
                        flex: 1;
                        padding: 12px 24px;
                        border: 1px solid currentcolor;
                        border-radius: 999px;
                        background: none;
                        color: var(--mut);
                        font: inherit;
                        cursor: pointer;
                    }
                    .approve {
                        color: inherit;
                        font-weight: 600;
                    }
                </style>
            </head>
            <body>
                <main>${content}</main>
            </body>
        </html>`;
    return new Response(body, { status, headers });
}
