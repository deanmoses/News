import { env } from 'cloudflare:workers';
import { CONNECTIONS, momentOf } from '@news/shared';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { removal } from '../../src/auth/removal';
import { orm, schema } from '../../src/db';
import { ORIGIN, call } from '../helpers';
import {
    ENDPOINT,
    OTHER_CALLBACKS,
    addSource,
    addUsers,
    approvalPath,
    connect,
    decide,
    listTools,
    openApproval,
    publishApp,
    refresh,
    send,
    sources,
    useTool,
} from '../mcp';
import { userCookie } from '../session';

const VERIFIER = 'a-verifier-that-is-long-enough-to-be-one-of-them';

beforeEach(async () => {
    await addUsers('ada', 'grace');
    publishApp();
});

async function connectionsOf(username: string): Promise<valibot.InferOutput<typeof CONNECTIONS>['connections']> {
    const response = await call('/api/connections', { headers: { cookie: await userCookie(username) } });
    return valibot.parse(CONNECTIONS, await response.json()).connections;
}

async function disconnect(username: string, id: string): Promise<Response> {
    return call(`/api/connections/${id}`, {
        method: 'DELETE',
        headers: { cookie: await userCookie(username), origin: ORIGIN },
    });
}

const SIGNED_IN = valibot.object({ signedInAs: valibot.string() });

describe('finding the way in', () => {
    it('starts with a refusal that says where to look', async () => {
        const response = await send(null, 'tools/list');

        expect(response.status).toBe(401);
        expect(response.headers.get('www-authenticate')).toContain(
            `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
        );
    });

    it('leads to the approval page', async () => {
        const resource = await call('/.well-known/oauth-protected-resource/mcp');
        const server = await call('/.well-known/oauth-authorization-server');

        await expect(resource.json()).resolves.toMatchObject({ resource: ENDPOINT, authorization_servers: [ORIGIN] });
        const metadata = await server.json();
        expect(metadata).toMatchObject({
            issuer: ORIGIN,
            authorization_endpoint: `${ORIGIN}/oauth/authorize`,
            token_endpoint: `${ORIGIN}/oauth/token`,
            client_id_metadata_document_supported: true,
            code_challenge_methods_supported: ['S256'],
        });
        expect(metadata).not.toHaveProperty('registration_endpoint');
    });

    it.for(['/.well-known/openid-configuration', '/oauth/register'])('finds nothing at %s', async (path) => {
        const response = await call(path);

        expect(response.status).toBe(404);
    });
});

describe('the approval page', () => {
    it('sends a user who is not logged in to log in and come back', async () => {
        const path = await approvalPath(VERIFIER);

        const response = await call(path, { redirect: 'manual' });

        expect(response.status).toBe(302);
        expect(response.headers.get('location')).toBe(`/login?next=${encodeURIComponent(path)}`);
    });

    it('says what is asking, who vouches for it and where access goes', async () => {
        const { response, html } = await openApproval('ada', VERIFIER);

        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
        expect(html).toContain('Connect Test app?');
        expect(html).toContain('<strong>app.example.com</strong>');
        expect(html).toContain('<strong>ada</strong>');
        expect(html).not.toContain('Access goes to');
    });

    it.each([
        { to: OTHER_CALLBACKS.site, said: 'Access goes to <strong>other.example.net</strong>' },
        { to: OTHER_CALLBACKS.program, said: 'a program on this computer (<strong>localhost</strong>)' },
    ])('warns when access goes elsewhere than to the site that vouches for the app: $to', async ({ to, said }) => {
        const path = await approvalPath(VERIFIER, { redirect_uri: to });

        const response = await call(path, { headers: { cookie: await userCookie('ada') } });

        const html = await response.text();
        expect(html).toContain('from <strong>app.example.com</strong>');
        expect(html).toContain(said);
    });

    it('shows the name an app gave itself as text, whatever is in it', async () => {
        publishApp('<script>alert(1)</script>');

        const { html } = await openApproval('ada', VERIFIER);

        expect(html).not.toContain('<script>');
        expect(html).toContain('&lt;script&gt;');
    });

    it('never sends anyone to an address the app did not publish', async () => {
        const path = await approvalPath(VERIFIER, { redirect_uri: 'https://evil.example.com/callback' });

        const response = await call(path, { redirect: 'manual', headers: { cookie: await userCookie() } });

        expect(response.status).toBe(400);
        expect(response.headers.get('location')).toBeNull();
    });

    it('sends someone who is no longer a user to log in', async () => {
        const { response } = await openApproval('nobody', VERIFIER);

        expect(response.status).toBe(302);
        expect(response.headers.get('location')).toMatch(/^\/login\?next=/v);
    });

    it('tells the app when the user cancels', async () => {
        const response = await decide(await openApproval('ada', VERIFIER), 'deny');

        const location = new URL(response.headers.get('location') ?? '');
        expect(location.origin).toBe('https://app.example.com');
        expect(location.searchParams.get('error')).toBe('access_denied');
        expect(location.searchParams.get('code')).toBeNull();
        await expect(connectionsOf('ada')).resolves.toStrictEqual([]);
    });

    it('takes no answer from another site', async () => {
        const response = await decide(
            await openApproval('ada', VERIFIER),
            'approve',
            'full',
            'https://evil.example.com',
        );

        expect(response.status).toBe(403);
    });

    it('takes no answer from a browser it was not shown in', async () => {
        const approval = await openApproval('ada', VERIFIER);

        const response = await decide({ ...approval, cookie: await userCookie('ada') }, 'approve');

        expect(response.status).toBe(400);
        await expect(connectionsOf('ada')).resolves.toStrictEqual([]);
    });

    it('takes one answer', async () => {
        const approval = await openApproval('ada', VERIFIER);
        await decide(approval, 'approve');

        const again = await decide(approval, 'approve');

        expect(again.status).toBe(400);
    });
});

describe('the endpoint', () => {
    it.for([
        { name: 'no token anyone was given', token: 'ada:grant:secret' },
        { name: 'a token for the rest of the API', token: 'news_token' },
    ])('refuses $name', async ({ token }) => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('news_token'));
        await orm(env.DB)
            .insert(schema.accessToken)
            .values({ tokenHash: new Uint8Array(digest).toHex(), username: 'ada', name: 'tests', scope: 'full' });

        const response = await send(token, 'tools/list');

        expect(response.status).toBe(401);
    });

    it('refuses the session of a browser', async () => {
        const response = await send(null, 'tools/list', {}, { cookie: await userCookie() });

        expect(response.status).toBe(401);
    });

    it('refuses a page of another site', async () => {
        const tokens = await connect('ada');

        const response = await send(tokens.access_token, 'tools/list', {}, { origin: 'https://evil.example.com' });

        expect(response.status).toBe(403);
    });

    it('gives tokens that work nowhere else', async () => {
        const tokens = await connect('ada');

        const response = await call('/api/reading-view', {
            headers: { authorization: `Bearer ${tokens.access_token}` },
        });

        expect(response.status).toBe(401);
    });

    it('tells the model what each tool takes', async () => {
        const tokens = await connect('ada');

        const tools = await listTools(tokens.access_token);

        expect(tools.find(({ name }) => name === 'set_source_following')).toMatchObject({
            inputSchema: {
                type: 'object',
                required: ['source', 'following', 'why'],
                additionalProperties: false,
                properties: { following: { type: 'boolean', description: 'True to follow it, false to stop.' } },
            },
        });
    });

    it('shows an app that only reads no tool that changes anything, and lets it use none', async () => {
        await addSource('A journal', 'https://journal.example.com/feed');
        const full = await connect('ada');
        const every = await listTools(full.access_token);
        const readOnly = await connect('ada', 'read');

        const shown = await listTools(readOnly.access_token);
        await send(readOnly.access_token, 'tools/call', {
            name: 'set_source_following',
            arguments: { source: 'A journal', following: false, why: 'Too much' },
        });

        const reads = every.filter(({ annotations }) => annotations['readOnlyHint'] === true);
        expect(every.map(({ name }) => name)).toContain('set_source_following');
        expect(shown.map(({ name }) => name)).toStrictEqual(reads.map(({ name }) => name));
        expect(shown.map(({ name }) => name)).not.toContain('set_source_following');
        await expect(sources()).resolves.toMatchObject([{ active: true }]);
    });

    it('tells a run that finished with a part missing from one that did not finish', async () => {
        const tokens = await connect('ada');
        const finishedAt = momentOf(new Date());
        await orm(env.DB)
            .insert(schema.run)
            .values([
                {
                    instanceId: 'stopped',
                    username: 'ada',
                    startedBy: 'hand',
                    finishedAt,
                    error: 'the database is away',
                },
                { instanceId: 'partial', username: 'ada', startedBy: 'hand', finishedAt, summary: '{"unscored":1}' },
            ]);

        const { text } = await useTool(tokens.access_token, 'get_status');

        expect(JSON.parse(text)).toMatchObject({ latestRuns: [{ state: 'warning' }, { state: 'failed' }] });
    });

    it('keeps to itself what went wrong when the fault is its own', async () => {
        const log = vi.spyOn(console, 'error').mockReturnValue();
        const tokens = await connect('ada');
        await env.DB.exec('ALTER TABLE run RENAME TO run_elsewhere');

        const answer = await useTool(tokens.access_token, 'get_status');

        expect(answer).toStrictEqual({ text: 'Something went wrong on the server; the log has it', isError: true });
        expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'mcp_tool_exception', tool: 'get_status' }));
    });

    it('answers an app of the protocol before this one', async () => {
        const tokens = await connect('ada');

        const response = await call('/mcp', {
            method: 'POST',
            headers: {
                authorization: `Bearer ${tokens.access_token}`,
                'content-type': 'application/json',
                accept: 'application/json, text/event-stream',
            },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                    protocolVersion: '2025-11-25',
                    capabilities: {},
                    clientInfo: { name: 'test', version: '1' },
                },
            }),
        });

        expect(response.status).toBe(200);
        await expect(response.text()).resolves.toContain('"protocolVersion":"2025-11-25"');
    });
});

describe('a connection', () => {
    it('acts as whoever approved it, with two users connected at once', async () => {
        const ada = await connect('ada');
        const grace = await connect('grace');

        const answers = await Promise.all(
            [ada, grace, ada].map(async ({ access_token: token }) => useTool(token, 'get_status')),
        );

        expect(answers.map(({ text }) => valibot.parse(SIGNED_IN, JSON.parse(text)).signedInAs)).toStrictEqual([
            'ada',
            'grace',
            'ada',
        ]);
    });

    it('is renewed by the app without asking the user again', async () => {
        const tokens = await connect('ada');

        const response = await refresh(tokens);

        const { access_token: renewed } = valibot.parse(
            valibot.object({ access_token: valibot.string() }),
            await response.json(),
        );
        expect((await send(renewed, 'tools/list')).status).toBe(200);
    });

    it('ends when its user is no longer a user', async () => {
        const tokens = await connect('ada');
        await env.DB.batch(removal('ada').map((statement) => env.DB.prepare(statement)));

        const response = await send(tokens.access_token, 'tools/list');

        expect(response.status).toBe(401);
    });

    it('is listed for its own user alone', async () => {
        await connect('ada', 'read');

        await expect(connectionsOf('ada')).resolves.toMatchObject([
            { app: 'Test app', access: 'read', site: 'app.example.com' },
        ]);
        await expect(connectionsOf('grace')).resolves.toStrictEqual([]);
    });

    it('says when it was last used, which renewing its access moves on', async () => {
        const tokens = await connect('ada');
        const [before] = await connectionsOf('ada');
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 60 * 60 * 1000 });
        onTestFinished(() => {
            vi.useRealTimers();
        });

        await refresh(tokens);

        const [after] = await connectionsOf('ada');
        const hoursFrom = (start = '', end = ''): number =>
            Math.round((Date.parse(end) - Date.parse(start)) / (60 * 60 * 1000));
        expect(hoursFrom(before?.since, before?.lastUsed)).toBe(0);
        expect(hoursFrom(after?.since, after?.lastUsed)).toBe(2);
    });

    it('replaces the one the same app had for the user, and no one else', async () => {
        const first = await connect('ada');
        const grace = await connect('grace');

        const second = await connect('ada', 'read');

        await expect(connectionsOf('ada')).resolves.toMatchObject([{ access: 'read' }]);
        expect((await send(first.access_token, 'tools/list')).status).toBe(401);
        expect((await refresh(first)).status).toBe(400);
        expect((await send(second.access_token, 'tools/list')).status).toBe(200);
        expect((await send(grace.access_token, 'tools/list')).status).toBe(200);
    });

    it('ends when its user disconnects it, and no other does', async () => {
        const ada = await connect('ada');
        const grace = await connect('grace');
        const [connection] = await connectionsOf('ada');

        const byGrace = await disconnect('grace', connection?.id ?? '');
        const byAda = await disconnect('ada', connection?.id ?? '');

        expect(byGrace.status).toBe(404);
        expect(byAda.status).toBe(204);
        expect((await send(ada.access_token, 'tools/list')).status).toBe(401);
        expect((await refresh(ada)).status).toBe(400);
        expect((await send(grace.access_token, 'tools/list')).status).toBe(200);
    });
});
