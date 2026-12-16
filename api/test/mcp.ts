import { env } from 'cloudflare:workers';
import type { TokenScope } from '@news/shared';
import * as valibot from 'valibot';
import { vi } from 'vitest';
import { orm, schema } from '../src/db';
import { feedsOf } from '../src/settings/feeds';
import { ORIGIN, addFollows, call } from './helpers';
import { userCookie } from './session';

// An app that connects to the MCP endpoint as Claude does, written against the standards rather than the library.

export const ENDPOINT = `${ORIGIN}/mcp`;
const CLIENT_ID = 'https://app.example.com/identity';
const CALLBACK = 'https://app.example.com/callback';
/** Where else the app may have access sent: to another site, and to a program on the user's computer. */
export const OTHER_CALLBACKS = { site: 'https://other.example.net/callback', program: 'http://localhost/callback' };
/** Where the protocol keeps what every request says about itself. */
const META = '_meta';
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

const TOKENS = valibot.object({ access_token: valibot.string(), refresh_token: valibot.string() });
export type Tokens = valibot.InferOutput<typeof TOKENS>;

/** Adds users, as the invite command does. */
export async function addUsers(...names: string[]): Promise<void> {
    await orm(env.DB)
        .insert(schema.user)
        .values(names.map((username) => ({ username })));
}

/** Adds a source that ada follows, or has stopped for `inactiveReason`, and grace has said nothing of. */
export async function addSource(name: string, feedUrl: string, inactiveReason: string | null = null): Promise<void> {
    const [row] = await orm(env.DB)
        .insert(schema.source)
        .values({ name, feedUrl, kind: 'read', cadence: 'weekly' })
        .returning({ id: schema.source.id });
    await addFollows('ada', { sourceId: row?.id ?? 0, active: inactiveReason === null, inactiveReason });
}

/** The sources as `username` has them. */
export async function sources(
    username = 'ada',
): Promise<{ feedUrl: string; active: boolean; inactiveReason: string | null }[]> {
    const feeds = await feedsOf(orm(env.DB), username);
    return feeds.map(({ feedUrl, active, inactiveReason }) => ({ feedUrl, active, inactiveReason }));
}

/**
 * Serves the document that says who the app is, at the address that is its id, and whatever `sites` holds, by address.
 */
export function publishApp(
    clientName = 'Test app',
    sites: Record<string, () => Response | Promise<Response>> = {},
): void {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const { url } = new Request(input);
        const site = sites[url];
        if (site !== undefined) {
            return site();
        }
        if (url !== CLIENT_ID) {
            throw new Error(`Unstubbed fetch of ${url}`);
        }
        return Response.json({
            client_id: CLIENT_ID,
            client_name: clientName,
            redirect_uris: [CALLBACK, ...Object.values(OTHER_CALLBACKS)],
            token_endpoint_auth_method: 'none',
        });
    });
}

async function challengeOf(verifier: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return new Uint8Array(digest).toBase64({ alphabet: 'base64url', omitPadding: true });
}

/** The address the app sends the user to. */
export async function approvalPath(verifier: string, changes: Record<string, string> = {}): Promise<string> {
    const asked = new URLSearchParams({
        response_type: 'code',
        client_id: CLIENT_ID,
        redirect_uri: CALLBACK,
        state: 'a-state',
        code_challenge: await challengeOf(verifier),
        code_challenge_method: 'S256',
        resource: ENDPOINT,
        ...changes,
    });
    return `/oauth/authorize?${asked.toString()}`;
}

/** Opens the approval page as `username`, and answers it with what its form would post back. */
export async function openApproval(
    username: string,
    verifier: string,
): Promise<{ html: string; response: Response; path: string; handle: string; cookie: string }> {
    const path = await approvalPath(verifier);
    const session = await userCookie(username);
    const response = await call(path, { headers: { cookie: session } });
    const html = await response.clone().text();
    const handle = /name="handle" value="(?<handle>[^"]+)"/v.exec(html)?.groups?.['handle'] ?? '';
    const set = response.headers.getSetCookie().map((header) => header.split(';', 1)[0]);
    return { html, response, path, handle, cookie: [session, ...set].join('; ') };
}

/** Presses a button of the approval page's form. */
export async function decide(
    approval: { path: string; handle: string; cookie: string },
    decision: 'approve' | 'deny',
    access: TokenScope = 'full',
    origin = ORIGIN,
): Promise<Response> {
    return call(approval.path, {
        method: 'POST',
        redirect: 'manual',
        headers: { ...FORM, origin, cookie: approval.cookie },
        body: new URLSearchParams({ handle: approval.handle, decision, access }).toString(),
    });
}

async function tokenRequest(fields: Record<string, string>): Promise<Response> {
    return call('/oauth/token', {
        method: 'POST',
        headers: FORM,
        body: new URLSearchParams({ client_id: CLIENT_ID, ...fields }).toString(),
    });
}

export async function refresh(tokens: Tokens): Promise<Response> {
    return tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
}

/** Connects the app as `username` from start to finish. Call publishApp() and addUsers() first. */
export async function connect(username: string, access: TokenScope = 'full'): Promise<Tokens> {
    const verifier = crypto.randomUUID().repeat(2);
    const decided = await decide(await openApproval(username, verifier), 'approve', access);
    const code = new URL(decided.headers.get('location') ?? '').searchParams.get('code') ?? '';
    const response = await tokenRequest({
        grant_type: 'authorization_code',
        code,
        redirect_uri: CALLBACK,
        code_verifier: verifier,
    });
    return valibot.parse(TOKENS, await response.json());
}

/** Sends one MCP message as an app of the stateless protocol does. */
export async function send(
    token: string | null,
    method: string,
    params: Record<string, unknown> = {},
    headers: Record<string, string> = {},
): Promise<Response> {
    const version = '2026-07-28';
    return call('/mcp', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': version,
            'mcp-method': method,
            ...(typeof params['name'] === 'string' && { 'mcp-name': params['name'] }),
            ...(token !== null && { authorization: `Bearer ${token}` }),
            ...headers,
        },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method,
            params: {
                ...params,
                [META]: {
                    'io.modelcontextprotocol/protocolVersion': version,
                    'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
                    'io.modelcontextprotocol/clientCapabilities': {},
                },
            },
        }),
    });
}

const LIST = valibot.object({
    result: valibot.object({
        tools: valibot.array(
            valibot.looseObject({
                name: valibot.string(),
                annotations: valibot.record(valibot.string(), valibot.unknown()),
            }),
        ),
    }),
});
const ANSWER = valibot.object({
    result: valibot.object({
        content: valibot.tuple([valibot.object({ text: valibot.string() })]),
        isError: valibot.optional(valibot.boolean(), false),
    }),
});

export async function listTools(token: string): Promise<valibot.InferOutput<typeof LIST>['result']['tools']> {
    const response = await send(token, 'tools/list');
    return valibot.parse(LIST, await response.json()).result.tools;
}

/** What a tool said, and whether it was an error. */
export async function useTool(
    token: string,
    name: string,
    input: Record<string, unknown> = {},
): Promise<{ text: string; isError: boolean }> {
    const response = await send(token, 'tools/call', { name, arguments: input });
    const { result } = valibot.parse(ANSWER, await response.json());
    return { text: result.content[0].text, isError: result.isError };
}
