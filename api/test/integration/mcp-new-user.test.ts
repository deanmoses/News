import { SETTINGS_CHANGES } from '@news/shared';
import { introspectWorkflow } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { addFollows, callAsUser } from '../helpers';
import { addUsers, connect, publishApp, useTool } from '../mcp';
import { item, readingView, sources } from '../reading-view';

// A user who starts with nothing, beside ada, who has been here a while. Everything they do is through MCP.

const FEED = 'https://kilns.example/feed';
const PAPER = 'https://paper.example/feed';

/** A feed of one item, published today. */
function feed(title: string, link: string): Response {
    return new Response(
        `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title><item><title>${title}</title>
        <link>${link}</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`,
        { headers: { 'Content-Type': 'application/rss+xml' } },
    );
}

/** What the model is made to say of every item, whoever it is asked for. */
function judgment(): Response {
    const said = { form: 'article', exclusions: [], interests: [], topic: 'Science', reason: 'A reason.', score: 80 };
    return Response.json({
        type: 'message',
        role: 'assistant',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(said) }],
        usage: { input_tokens: 100, output_tokens: 20 },
    });
}

let joan = '';

async function ask(name: string, input: Record<string, unknown> = {}): Promise<unknown> {
    const { text, isError } = await useTool(joan, name, input);
    if (isError) {
        throw new Error(text);
    }
    return valibot.parse(valibot.pipe(valibot.string(), valibot.parseJson()), text);
}

async function refusal(name: string, input: Record<string, unknown>): Promise<string> {
    const { text, isError } = await useTool(joan, name, input);
    expect(isError).toBe(true);
    return text;
}

beforeEach(async () => {
    await sources();
    await item('aaaaaaaaa1', 1, 90, { title: 'An old friend' });
    await item('aaaaaaaaa2', 2, 90, { title: 'Only for ada' });
    await addUsers('joan');
    publishApp('Test app', {
        [FEED]: () => feed('A wood kiln', 'https://kilns.example/wood'),
        [PAPER]: () => feed('A bridge', 'https://paper.example/bridge'),
        'https://api.anthropic.com/v1/messages': judgment,
    });
    ({ access_token: joan } = await connect('joan'));
});

describe('a new user', () => {
    it('gets from nothing to a reading view of their own', async () => {
        const adas = await readingView('ada');
        await expect(readingView('joan')).resolves.toMatchObject({ setup: 'sources', items: [], leftOut: [] });
        await expect(ask('find_items', { words: 'friend' })).resolves.toMatchObject({ items: [] });

        // What others follow can be followed too.
        const listed = await ask('list_sources');
        expect(listed).toMatchObject({ following: [], stopped: [], notFollowed: [{}, {}, {}] });
        await ask('set_source_following', { source: 'Paper', following: true, why: 'Good.' });
        await ask('add_source', {
            source: 'Kilns',
            feedUrl: FEED,
            kind: 'read',
            cadence: 'monthly',
            description: 'On pots',
            why: 'Pots.',
        });
        await expect(readingView('joan')).resolves.toMatchObject({ setup: 'preferences', blank: 'waiting' });
        await ask('save_about', { about: 'Makes pots.', why: 'Theirs.' });
        await ask('save_like', { name: 'Pottery', description: 'Any of it.', why: 'Theirs.' });

        await expect(ask('get_status')).resolves.toMatchObject({ signedInAs: 'joan', checkNow: { costInCents: 1 } });
        await using runs = await introspectWorkflow(env.PIPELINE);
        await ask('check_now', { agreedCents: 1 });
        const [run] = await runs.get();
        await run?.waitForStatus('complete');

        const { items, setup, blank } = await readingView('joan');
        expect({ setup, blank }).toStrictEqual({ setup: null, blank: null });
        expect(items.map(({ title }) => title).toSorted()).toStrictEqual(['A bridge', 'A wood kiln', 'An old friend']);
        await expect(ask('find_items', { words: 'kiln' })).resolves.toMatchObject({
            items: [{ place: 'made the cut' }],
        });
        await expect(ask('find_items', { words: 'only for ada' })).resolves.toMatchObject({ items: [] });

        // Nothing is scored for ada by joan's check, not even what it brought from a paper they both follow.
        const after = await readingView('ada');
        expect(after.items.map(({ id }) => id)).toStrictEqual(adas.items.map(({ id }) => id));
        const changes = await callAsUser('/api/settings/changes', {}, 'ada');
        expect(valibot.parse(SETTINGS_CHANGES, await changes.json()).changes).toStrictEqual([]);
    });
});

describe('a source followed while a check is going on', () => {
    it('is brought in by another as that one ends, and by no third', async () => {
        await using runs = await introspectWorkflow(env.PIPELINE);
        const database = orm(env.DB);
        const { run } = schema;
        await ask('set_source_following', { source: 'Paper', following: true, why: 'Good.' });
        // The check finds the second source followed only as it ends: it is followed while the first is being scored.
        let isFollowed = false;
        const judgeOnceFollowed = async (): Promise<Response> => {
            if (!isFollowed) {
                isFollowed = true;
                await addFollows('joan', { sourceId: 2 });
            }
            return judgment();
        };
        publishApp('Test app', {
            [PAPER]: () => feed('A bridge', 'https://paper.example/bridge'),
            'https://api.anthropic.com/v1/messages': judgeOnceFollowed,
        });

        await ask('check_now', { agreedCents: 1 });
        await (await runs.get())[0]?.waitForStatus('complete');
        await expect.poll(async () => (await runs.get()).length).toBe(2);
        await (await runs.get())[1]?.waitForStatus('complete');

        const { items } = await readingView('joan');
        expect(items.map(({ title }) => title).toSorted()).toStrictEqual(['A bridge', 'An old friend', 'Only for ada']);
        await expect(database.$count(run, eq(run.username, 'joan'))).resolves.toBe(2);
    });
});

describe('checking now', () => {
    it('is refused to one who follows nothing, and to one who has not agreed to the cost', async () => {
        await expect(refusal('check_now', { agreedCents: 100 })).resolves.toContain('follow no source');
        await ask('set_source_following', { source: 'Paper', following: true, why: 'Good.' });
        await expect(refusal('check_now', { agreedCents: 0 })).resolves.toContain('It would cost 1 cents');

        await expect(orm(env.DB).select().from(schema.run).all()).resolves.toStrictEqual([]);
    });

    it('scores everything again only when asked, and only for the one who asked', async () => {
        await ask('set_source_following', { source: 'Paper', following: true, why: 'Good.' });
        await item('aaaaaaaaa3', 1, 20, { title: 'Low for both', users: ['ada', 'joan'] });
        const scores = async (): Promise<unknown> => {
            const { itemId, username, score } = schema.score;
            const rows = await orm(env.DB).select({ itemId, username, score }).from(schema.score).all();
            return Object.fromEntries(
                rows.filter((row) => row.itemId === 'aaaaaaaaa3').map((row) => [row.username, row.score]),
            );
        };
        await using runs = await introspectWorkflow(env.PIPELINE);

        await ask('check_now', { agreedCents: 1 });
        await (await runs.get())[0]?.waitForStatus('complete');
        await expect(scores()).resolves.toStrictEqual({ ada: 20, joan: 20 });

        await ask('check_now', { agreedCents: 1, everythingAgain: true });
        await (await runs.get())[1]?.waitForStatus('complete');
        await expect(scores()).resolves.toStrictEqual({ ada: 20, joan: 80 });
    });
});

describe('a trial', () => {
    it('is refused until there is something to try it on', async () => {
        await ask('set_source_following', { source: 'Paper', following: true, why: 'Good.' });

        await expect(refusal('try_preferences', { note: 'A try.', about: 'New.', agreedCents: 5 })).resolves.toContain(
            'Nothing has been scored yet',
        );
        await expect(orm(env.DB).select().from(schema.trial).all()).resolves.toStrictEqual([]);
    });
});
