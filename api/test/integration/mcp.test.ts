import { env } from 'cloudflare:workers';
import { CONNECTIONS } from '@news/shared';
import { eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { removal } from '../../src/auth/removal';
import { orm, schema } from '../../src/db';
import { feedsOf } from '../../src/settings/feeds';
import { ORIGIN, addFollows, call } from '../helpers';
import {
    ENDPOINT,
    addUsers,
    approvalPath,
    connect,
    decide,
    listTools,
    openApproval,
    publishApp,
    refresh,
    send,
    useTool,
} from '../mcp';
import { readerCookie } from '../session';

const VERIFIER = 'a-verifier-that-is-long-enough-to-be-one-of-them';

beforeEach(async () => {
    await addUsers('ada', 'grace');
    publishApp();
});

/** Adds a source that ada follows, or has stopped for `inactiveReason`, and grace has said nothing of. */
async function addSource(name: string, feedUrl: string, inactiveReason: string | null = null): Promise<void> {
    const [row] = await orm(env.DB)
        .insert(schema.source)
        .values({ name, feedUrl, kind: 'read', cadence: 'weekly' })
        .returning({ id: schema.source.id });
    await addFollows('ada', { sourceId: row?.id ?? 0, active: inactiveReason === null, inactiveReason });
}

/** The sources as `reader` has them. */
async function sources(reader = 'ada'): Promise<{ feedUrl: string; active: boolean; inactiveReason: string | null }[]> {
    const feeds = await feedsOf(orm(env.DB), reader);
    return feeds.map(({ feedUrl, active, inactiveReason }) => ({ feedUrl, active, inactiveReason }));
}

async function connectionsOf(reader: string): Promise<valibot.InferOutput<typeof CONNECTIONS>['connections']> {
    const response = await call('/api/connections', { headers: { cookie: await readerCookie(reader) } });
    return valibot.parse(CONNECTIONS, await response.json()).connections;
}

async function disconnect(reader: string, id: string): Promise<Response> {
    return call(`/api/connections/${id}`, {
        method: 'DELETE',
        headers: { cookie: await readerCookie(reader), origin: ORIGIN },
    });
}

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
    it('sends a reader who is not logged in to log in and come back', async () => {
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
    });

    it('shows the name an app gave itself as text, whatever is in it', async () => {
        publishApp('<script>alert(1)</script>');

        const { html } = await openApproval('ada', VERIFIER);

        expect(html).not.toContain('<script>');
        expect(html).toContain('&lt;script&gt;');
    });

    it('never sends anyone to an address the app did not publish', async () => {
        const path = await approvalPath(VERIFIER, { redirect_uri: 'https://evil.example.com/callback' });

        const response = await call(path, { redirect: 'manual', headers: { cookie: await readerCookie() } });

        expect(response.status).toBe(400);
        expect(response.headers.get('location')).toBeNull();
    });

    it('sends someone who is no longer a user to log in', async () => {
        const { response } = await openApproval('nobody', VERIFIER);

        expect(response.status).toBe(302);
        expect(response.headers.get('location')).toMatch(/^\/login\?next=/v);
    });

    it('tells the app when the reader cancels', async () => {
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

        const response = await decide({ ...approval, cookie: await readerCookie('ada') }, 'approve');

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
        const response = await send(null, 'tools/list', {}, { cookie: await readerCookie() });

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

    it('lists its tools, each saying whether it changes anything', async () => {
        const tokens = await connect('ada');

        const tools = await listTools(tokens.access_token);

        expect(tools.map(({ name, annotations }) => [name, annotations['readOnlyHint']])).toStrictEqual([
            ['get_status', true],
            ['list_sources', true],
            ['add_source', false],
            ['set_source_following', false],
            ['set_source_stance', false],
            ['get_preferences', true],
            ['try_preferences', false],
            ['get_trial', true],
        ]);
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
        const tokens = await connect('ada', 'read');

        const tools = await listTools(tokens.access_token);
        await send(tokens.access_token, 'tools/call', {
            name: 'set_source_following',
            arguments: { source: 'A journal', following: false, why: 'Too much' },
        });

        expect(tools.map(({ name }) => name)).toStrictEqual([
            'get_status',
            'list_sources',
            'get_preferences',
            'get_trial',
        ]);
        await expect(sources()).resolves.toMatchObject([{ active: true }]);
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
    it('acts as whoever approved it, with two readers connected at once', async () => {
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

    it('is renewed by the app without asking the reader again', async () => {
        const tokens = await connect('ada');

        const response = await refresh(tokens);

        const { access_token: renewed } = valibot.parse(
            valibot.object({ access_token: valibot.string() }),
            await response.json(),
        );
        await expect(listTools(renewed)).resolves.toHaveLength(8);
    });

    it('ends when its reader is no longer a user', async () => {
        const tokens = await connect('ada');
        await env.DB.batch(removal('ada').map((statement) => env.DB.prepare(statement)));

        const response = await send(tokens.access_token, 'tools/list');

        expect(response.status).toBe(401);
    });

    it('is listed for its own reader alone', async () => {
        await connect('ada', 'read');

        await expect(connectionsOf('ada')).resolves.toMatchObject([{ app: 'Test app', access: 'read' }]);
        await expect(connectionsOf('grace')).resolves.toStrictEqual([]);
    });

    it('ends when its reader disconnects it, and no other does', async () => {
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

const SIGNED_IN = valibot.object({ signedInAs: valibot.string() });

describe('following a source', () => {
    const TOOL = 'set_source_following';

    it('stops a source by its name, and records who did it through what and why', async () => {
        await addSource('A journal', 'https://journal.example.com/1');
        const tokens = await connect('ada');

        const { isError } = await useTool(tokens.access_token, TOOL, {
            source: 'a Journal',
            following: false,
            why: 'Too much of it',
        });

        expect(isError).toBe(false);
        await expect(sources()).resolves.toStrictEqual([
            { feedUrl: 'https://journal.example.com/1', active: false, inactiveReason: 'Too much of it' },
        ]);
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            {
                username: 'ada',
                via: 'token',
                tokenName: 'Test app',
                operation: 'source.turn_off',
                why: 'Too much of it',
            },
        ]);
    });

    it('follows and stops for whoever signed in, and nobody else', async () => {
        await addSource('A journal', 'https://journal.example.com/1');
        const tokens = await connect('grace');
        const input = { source: 'A journal', why: 'Said so' };

        const followed = await useTool(tokens.access_token, TOOL, { ...input, following: true });
        const afterFollowing = [await sources('ada'), await sources('grace')];
        await useTool(tokens.access_token, TOOL, { ...input, following: false });

        expect(followed.isError).toBe(false);
        expect(afterFollowing).toMatchObject([[{ active: true }], [{ active: true }]]);
        await expect(sources('ada')).resolves.toMatchObject([{ active: true }]);
        await expect(sources('grace')).resolves.toMatchObject([{ active: false, inactiveReason: 'Said so' }]);
    });

    it('leaves a source that is already stopped as it is, with its reason', async () => {
        await addSource('A journal', 'https://journal.example.com/1', 'Moved');
        const tokens = await connect('ada');

        const { isError } = await useTool(tokens.access_token, TOOL, {
            source: 'A journal',
            following: false,
            why: 'Dull',
        });

        expect(isError).toBe(false);
        await expect(sources()).resolves.toMatchObject([{ active: false, inactiveReason: 'Moved' }]);
    });

    it('turns down, with the reason, a source the reader never followed', async () => {
        await addSource('A journal', 'https://journal.example.com/1');
        const tokens = await connect('grace');

        await useTool(tokens.access_token, TOOL, { source: 'A journal', following: false, why: 'Too long' });

        await expect(sources('grace')).resolves.toMatchObject([{ active: false, inactiveReason: 'Too long' }]);
        await expect(sources('ada')).resolves.toMatchObject([{ active: true, inactiveReason: null }]);
    });

    it.each([
        { following: false, feed: 'https://journal.example.com/1', after: [false, true, false] },
        { following: true, feed: 'https://journal.example.com/3', after: [true, true, true] },
    ])('changes nothing of a source with several feeds until told which ($following)', async (wanted) => {
        await addSource('A journal', 'https://journal.example.com/1');
        await addSource('A journal', 'https://journal.example.com/2');
        await addSource('A journal', 'https://journal.example.com/3', 'Moved');
        const tokens = await connect('ada');
        const input = { source: 'A journal', following: wanted.following, why: 'Said so' };

        const vague = await useTool(tokens.access_token, TOOL, input);
        const untouched = await sources();
        const exact = await useTool(tokens.access_token, TOOL, { ...input, feedUrl: wanted.feed });
        const after = await sources();

        expect(vague).toStrictEqual({
            text: 'That source has several feeds. Say which one: https://journal.example.com/1 (followed); https://journal.example.com/2 (followed); https://journal.example.com/3 (stopped: Moved)',
            isError: true,
        });
        expect(untouched.map(({ active }) => active)).toStrictEqual([true, true, false]);
        expect(exact.isError).toBe(false);
        expect(after.map(({ active }) => active)).toStrictEqual(wanted.after);
    });

    it('offers the names that hold one it does not know', async () => {
        await addSource('The London Journal', 'https://journal.example.com/1');
        const tokens = await connect('ada');

        const answer = await useTool(tokens.access_token, TOOL, { source: 'journal', following: false, why: 'Dull' });

        expect(answer).toStrictEqual({
            text: 'No source is called that. Did you mean: The London Journal?',
            isError: true,
        });
    });

    it('keeps to itself what went wrong when the fault is its own', async () => {
        const log = vi.spyOn(console, 'error').mockReturnValue();
        const tokens = await connect('ada');
        await env.DB.exec('ALTER TABLE run RENAME TO run_elsewhere');

        const answer = await useTool(tokens.access_token, 'get_status');

        expect(answer).toStrictEqual({ text: 'Something went wrong on the server; the log has it', isError: true });
        expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'mcp_tool_exception', tool: 'get_status' }));
    });
});

describe('setting a stance on a source', () => {
    const TOOL = 'set_source_stance';

    /** The stance and its note on each feed, as `reader` has them. */
    async function stances(reader = 'ada'): Promise<[string, string | null][]> {
        const feeds = await feedsOf(orm(env.DB), reader);
        return feeds.map(({ stance, stanceNote }) => [stance, stanceNote]);
    }

    it.each([
        { stance: 'favorite', stored: 'favourite' },
        { stance: 'always shown', stored: 'exempt' },
    ])('makes a source $stance by its name, for whoever signed in alone', async ({ stance, stored }) => {
        await addSource('A journal', 'https://journal.example.com/1');
        await addFollows('grace', { sourceId: 1 });
        const ada = await connect('ada');
        const grace = await connect('grace');

        const { isError } = await useTool(ada.access_token, TOOL, { source: 'a Journal', stance, why: 'Never dull' });
        const adas = await useTool(ada.access_token, 'list_sources');
        const graces = await useTool(grace.access_token, 'list_sources');

        expect(isError).toBe(false);
        await expect(stances('ada')).resolves.toStrictEqual([[stored, 'Never dull']]);
        await expect(stances('grace')).resolves.toStrictEqual([['normal', null]]);
        expect(JSON.parse(adas.text)).toMatchObject({ following: [{ stance, stanceNote: 'Never dull' }] });
        expect(graces.text).not.toContain('stance');
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            { username: 'ada', tokenName: 'Test app', operation: 'source.set_stance', why: 'Never dull' },
        ]);
    });

    it('sets and clears it on every feed of the name, and on no other source', async () => {
        await addSource('A journal', 'https://journal.example.com/1', 'Moved');
        await addSource('A journal', 'https://journal.example.com/2');
        await addSource('A journal', 'https://journal.example.com/3');
        await addSource('A digest', 'https://digest.example.com/1');
        const tokens = await connect('ada');
        const input = { source: 'A journal', why: 'Said so' };

        const set = await useTool(tokens.access_token, TOOL, { ...input, stance: 'favorite' });
        const afterSetting = await stances();
        const cleared = await useTool(tokens.access_token, TOOL, { ...input, stance: 'normal' });

        const said = { source: 'A journal', stance: 'favorite', stanceNote: 'Said so' };
        expect(JSON.parse(set.text)).toMatchObject({
            stance: 'favorite',
            feeds: [
                { ...said, feedUrl: 'https://journal.example.com/2' },
                { ...said, feedUrl: 'https://journal.example.com/3' },
            ],
        });
        expect(afterSetting).toStrictEqual([
            ['favourite', 'Said so'],
            ['favourite', 'Said so'],
            ['favourite', 'Said so'],
            ['normal', null],
        ]);
        expect(cleared.isError).toBe(false);
        await expect(stances()).resolves.toStrictEqual(Array.from({ length: 4 }, () => ['normal', null]));
    });

    it('refuses a source the reader does not follow', async () => {
        await addSource('A journal', 'https://journal.example.com/1');
        const tokens = await connect('grace');

        const answer = await useTool(tokens.access_token, TOOL, {
            source: 'A journal',
            stance: 'favorite',
            why: 'Said so',
        });

        expect(answer).toStrictEqual({
            text: 'The reader does not follow that source, and a stance is for one they follow',
            isError: true,
        });
        await expect(stances('grace')).resolves.toStrictEqual([['normal', null]]);
    });

    it('offers the names that hold one it does not know', async () => {
        await addSource('The London Journal', 'https://journal.example.com/1');
        const tokens = await connect('ada');

        const answer = await useTool(tokens.access_token, TOOL, {
            source: 'journal',
            stance: 'always shown',
            why: 'Said so',
        });

        expect(answer).toStrictEqual({
            text: 'No source is called that. Did you mean: The London Journal?',
            isError: true,
        });
        await expect(stances()).resolves.toStrictEqual([['normal', null]]);
    });
});

describe('listing the sources', () => {
    const JOURNAL = { source: 'A journal', feedUrl: 'https://journal.example.com/1', kind: 'read', cadence: 'weekly' };
    const DIGEST = { source: 'A digest', feedUrl: 'https://digest.example.com/1', kind: 'read', cadence: 'weekly' };

    it('says where whoever signed in stands on each, and nothing of where another does', async () => {
        await addSource(JOURNAL.source, JOURNAL.feedUrl);
        await addSource(DIGEST.source, DIGEST.feedUrl, 'Dull');
        const [ada, grace] = [await connect('ada', 'read'), await connect('grace', 'read')];

        const adas = await useTool(ada.access_token, 'list_sources');
        const graces = await useTool(grace.access_token, 'list_sources');

        expect(JSON.parse(adas.text)).toStrictEqual({
            following: [JOURNAL],
            stopped: [{ ...DIGEST, because: 'Dull' }],
            notFollowed: [],
        });
        expect(JSON.parse(graces.text)).toStrictEqual({ following: [], stopped: [], notFollowed: [JOURNAL, DIGEST] });
    });

    it('says which are favorites or always shown, and the note only when there is one', async () => {
        await addSource(JOURNAL.source, JOURNAL.feedUrl);
        await addSource(DIGEST.source, DIGEST.feedUrl);
        const { follow } = schema;
        const database = orm(env.DB);
        await database.update(follow).set({ stance: 'favourite', stanceNote: 'Trusted' }).where(eq(follow.sourceId, 1));
        await database.update(follow).set({ stance: 'exempt' }).where(eq(follow.sourceId, 2));
        const tokens = await connect('ada', 'read');

        const { text } = await useTool(tokens.access_token, 'list_sources');

        expect(JSON.parse(text)).toMatchObject({
            following: [
                { ...JOURNAL, stance: 'favorite', stanceNote: 'Trusted' },
                { ...DIGEST, stance: 'always shown' },
            ],
        });
        expect(text.match(/stanceNote/gv)).toHaveLength(1);
    });

    it.each(['JOURNAL', 'journal.example.com'])('finds those with %s in the name or address', async (matching) => {
        await addSource(JOURNAL.source, JOURNAL.feedUrl);
        await addSource(DIGEST.source, DIGEST.feedUrl);
        const tokens = await connect('ada');

        const { text } = await useTool(tokens.access_token, 'list_sources', { matching });

        expect(JSON.parse(text)).toStrictEqual({ following: [JOURNAL], stopped: [], notFollowed: [] });
    });
});

describe('adding a source', () => {
    const FEED = 'https://journal.example.com/feed';
    const INPUT = {
        source: 'A journal',
        feedUrl: FEED,
        kind: 'read',
        cadence: 'monthly',
        following: true,
        why: 'Slow',
    };
    const XML = '<rss version="2.0"><channel><title>A journal</title></channel></rss>';

    it('has whoever signed in follow it, and nobody else, and records it', async () => {
        publishApp('Test app', { [FEED]: () => new Response(XML) });
        const tokens = await connect('grace');

        const { text, isError } = await useTool(tokens.access_token, 'add_source', INPUT);

        expect(isError).toBe(false);
        expect({ ...JSON.parse(text), why: 'Slow' }).toStrictEqual({ ...INPUT, stoppedBecause: null });
        await expect(sources('grace')).resolves.toMatchObject([{ feedUrl: FEED, active: true }]);
        await expect(sources('ada')).resolves.toMatchObject([{ feedUrl: FEED, active: false, inactiveReason: null }]);
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            { username: 'grace', tokenName: 'Test app', operation: 'source.add', why: 'Slow' },
        ]);
    });

    it('keeps one that was turned down, without asking its site', async () => {
        const tokens = await connect('ada');

        const { isError } = await useTool(tokens.access_token, 'add_source', { ...INPUT, following: false });

        expect(isError).toBe(false);
        await expect(sources()).resolves.toStrictEqual([{ feedUrl: FEED, active: false, inactiveReason: 'Slow' }]);
    });

    it('follows one another reader added as it is, and says what it is', async () => {
        await addSource('The Journal', FEED);
        const tokens = await connect('grace');

        const { text } = await useTool(tokens.access_token, 'add_source', INPUT);

        expect(JSON.parse(text)).toMatchObject({ source: 'The Journal', cadence: 'weekly', following: true });
    });

    it.each([
        { name: 'what is not a feed', site: () => new Response('<html></html>'), says: 'did not answer with a feed' },
        { name: 'a site that refuses', site: () => new Response('', { status: 403 }), says: '403' },
    ])('refuses $name, and says so', async ({ site, says }) => {
        publishApp('Test app', { [FEED]: site });
        const tokens = await connect('ada');

        const { text, isError } = await useTool(tokens.access_token, 'add_source', INPUT);

        expect(isError).toBe(true);
        expect(text).toContain(says);
        await expect(sources()).resolves.toStrictEqual([]);
    });

    it('refuses one the reader stopped, with the reason they gave', async () => {
        await addSource('A journal', FEED, 'Dull');
        const tokens = await connect('ada');

        const answer = await useTool(tokens.access_token, 'add_source', INPUT);

        expect(answer).toStrictEqual({
            text: 'You already have that feed, as A journal (stopped: Dull)',
            isError: true,
        });
    });

    it('is not for an app that only reads', async () => {
        const tokens = await connect('ada', 'read');

        await send(tokens.access_token, 'tools/call', { name: 'add_source', arguments: INPUT });

        await expect(sources()).resolves.toStrictEqual([]);
    });
});
