import { type Day, type Moment, momentOf } from '@news/shared';
import { introspectWorkflow } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { PARSER_VERSION } from '../../src/pipeline/feed';
import { ORIGIN, addFollows, addUser, callAsUser } from '../helpers';
import { connect, publishApp, useTool } from '../mcp';
import { readingView } from '../reading-view';

// What following a source sets off: its feed is asked and its items are scored, for the user who followed it alone. Ada
// follows the paper, which was collected two hours ago; grace follows the others.

const PAPER = 'https://paper.example/feed';
const CHANNEL = 'https://channel.example/feed';
const KILNS = 'https://kilns.example/feed';
const NEW = 'https://new.example/feed';
const MODEL = 'https://api.anthropic.com/v1/messages';

function minutesAgo(minutes: number): Moment {
    return momentOf(new Date(Date.now() - minutes * 60_000));
}

/** A feed of one item, published today. */
function feed(url: string): Response {
    const { host } = new URL(url);
    return new Response(
        `<?xml version="1.0"?><rss version="2.0"><channel><title>${host}</title><item><title>From ${host}</title>
        <link>https://${host}/piece</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`,
        { headers: { 'Content-Type': 'application/rss+xml' } },
    );
}

/** What the model says of every item or, asked which repeat one another, that none do. */
function judgment(isGrouping = false): Response {
    const said = { form: 'article', exclusions: [], interests: [], topic: 'Science', reason: 'A reason.', score: 80 };
    return Response.json({
        type: 'message',
        role: 'assistant',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(isGrouping ? { groups: [] } : said) }],
        usage: { input_tokens: 100, output_tokens: 20 },
    });
}

/** The feeds asked for, in order. */
let asked: string[] = [];

/** The sites and the model. `onscore` is called before an item is judged. */
function world(onscore?: () => Promise<void>): void {
    asked = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const request = new Request(input, init);
        if (request.url === MODEL) {
            await onscore?.();
            return judgment((await request.text()).includes('Here are'));
        }
        if ([PAPER, CHANNEL, KILNS].includes(request.url)) {
            asked.push(request.url);
            return feed(request.url);
        }
        return new Response('', { status: 404 });
    });
}

async function press(name: string, username = 'ada'): Promise<void> {
    const init = { method: 'PUT', headers: { origin: ORIGIN }, body: JSON.stringify({ name, kind: 'read' }) };
    expect((await callAsUser('/api/settings/sources/following', init, username)).status).toBe(200);
}

/** Does `work`, and sees every run that comes of it to its end. Answers how many there were. */
async function settled(work: () => Promise<unknown>): Promise<number> {
    await using runs = await introspectWorkflow(env.PIPELINE);
    await work();
    let seen = 0;
    for (let all = await runs.get(); seen < all.length; all = await runs.get()) {
        await all[seen]?.waitForStatus('complete');
        seen += 1;
    }
    return seen;
}

async function titles(username = 'ada'): Promise<string[]> {
    const { items } = await readingView(username);
    return items.map(({ title }) => title).toSorted();
}

/** A run ada had, which did `summary`. */
async function ran(minutes: number, summary: object): Promise<void> {
    const at = minutesAgo(minutes);
    const row = { username: 'ada', startedBy: 'user', createdAt: at, updatedAt: at, finishedAt: at } as const;
    await orm(env.DB)
        .insert(schema.run)
        .values({ ...row, instanceId: crypto.randomUUID(), summary: JSON.stringify(summary) });
}

const DID = {
    feeds: 1,
    failedFeeds: [],
    newItems: 0,
    scored: 0,
    unscored: 0,
    stopped: [],
    groupingStopped: null,
    appleFailed: [],
    pagesAsked: 0,
};

beforeEach(async () => {
    const old = { feedCollectedAt: minutesAgo(120), feedParser: PARSER_VERSION };
    await orm(env.DB)
        .insert(schema.source)
        .values([
            { id: 1, name: 'Paper', feedUrl: PAPER, kind: 'read', ...old },
            { id: 2, name: 'Channel', feedUrl: CHANNEL, kind: 'read', ...old },
            { id: 3, name: 'Kilns', feedUrl: KILNS, kind: 'read', ...old },
        ]);
    await addUser('ada');
    await addFollows('ada', { sourceId: 1, createdAt: minutesAgo(300), updatedAt: minutesAgo(300) });
    await addFollows('grace', { sourceId: 2 }, { sourceId: 3 });
    await ran(120, DID);
});

describe('following a source', () => {
    it('asks its feed and no other, and scores what it has for that user alone', async () => {
        world();

        await expect(settled(async () => press('Channel'))).resolves.toBe(1);

        expect(asked).toStrictEqual([CHANNEL]);
        await expect(titles()).resolves.toStrictEqual(['From channel.example']);
        const scores = await orm(env.DB).select().from(schema.score).all();
        expect(scores.map(({ username }) => username)).toStrictEqual(['ada']);
    });

    it('starts nothing when its feed answered within the hour and nothing in it waits', async () => {
        world();
        await orm(env.DB)
            .update(schema.source)
            .set({ feedCollectedAt: minutesAgo(5) });

        await expect(settled(async () => press('Channel'))).resolves.toBe(0);
    });

    it('is taken in by the run that is going, when that one is still scoring', async () => {
        let isPressed = false;
        world(async () => {
            if (isPressed) {
                return;
            }
            isPressed = true;
            await press('Kilns');
        });

        await expect(settled(async () => press('Channel'))).resolves.toBe(1);

        expect(asked).toStrictEqual([CHANNEL, KILNS]);
        await expect(titles()).resolves.toStrictEqual(['From channel.example', 'From kilns.example']);
        const { summary } = (await orm(env.DB).select().from(schema.run).orderBy(schema.run.id).all()).at(-1) ?? {};
        expect(JSON.parse(summary ?? '')).toMatchObject({ justFollowed: true, feeds: 2, newItems: 2, scored: 2 });
    });

    it('does the same through an AI, for a source added as for one that is here', async () => {
        publishApp('Test app', {
            [PAPER]: () => feed(PAPER),
            [CHANNEL]: () => feed(CHANNEL),
            [NEW]: () => feed(NEW),
            [MODEL]: () => judgment(),
        });
        const { access_token: token } = await connect('ada');

        await settled(async () =>
            useTool(token, 'set_source_following', { source: 'Channel', following: true, why: 'Good.' }),
        );
        await expect(titles()).resolves.toStrictEqual(['From channel.example']);

        const added = { source: 'New', feedUrl: NEW, kind: 'read', cadence: 'weekly' };
        await settled(async () => useTool(token, 'add_source', { ...added, description: 'New', why: 'Good.' }));
        await expect(titles()).resolves.toStrictEqual(['From channel.example', 'From new.example']);
    });

    it('gives the user a whole run after, when it stood in the way of the one the daily run had for them', async () => {
        const database = orm(env.DB);
        let isDone = false;
        // The daily run collects the paper and leaves ada to the run she has, once that has chosen what to score.
        world(async () => {
            if (isDone) {
                return;
            }
            isDone = true;
            const link = 'https://paper.example/daily';
            const publishedOn = '2026-12-07' as Day;
            await database
                .insert(schema.item)
                .values({ id: 'aaaaaaaaa1', sourceId: 1, title: 'From the daily run', link, publishedOn });
            await database.insert(schema.run).values({
                instanceId: 'daily',
                startedBy: 'schedule',
                cron: '0 13 * * *',
                finishedAt: momentOf(new Date(Date.now() + 1000)),
            });
        });

        await expect(settled(async () => press('Channel'))).resolves.toBe(2);

        await expect(titles()).resolves.toContain('From the daily run');
    });
});

describe('a check of what was just followed', () => {
    it('leaves the warning about another feed as it was, when it goes well', async () => {
        await ran(60, { ...DID, failedFeeds: [{ source: 'Paper', error: 'HTTP 500', lastCollected: null }] });
        await expect(readingView()).resolves.toMatchObject({ run: { health: 'warning' } });

        await ran(5, { ...DID, justFollowed: true });
        await expect(readingView()).resolves.toMatchObject({ run: { health: 'warning' } });

        // A run of everything is how things stand.
        await ran(1, DID);
        await expect(readingView()).resolves.toMatchObject({ run: { health: 'good' } });
    });

    it('is said to be coming while it goes on, and not of a run the user started for anything else', async () => {
        const { run } = schema;
        const going = { instanceId: 'going', username: 'ada', startedBy: 'user' } as const;
        await orm(env.DB).insert(run).values(going);
        await expect(readingView()).resolves.toMatchObject({ isComing: false });

        await addFollows('ada', { sourceId: 2 });
        await expect(readingView()).resolves.toMatchObject({ isComing: true });
        await expect(readingView('grace')).resolves.toMatchObject({ isComing: false });

        await orm(env.DB)
            .update(run)
            .set({ finishedAt: momentOf(new Date()) })
            .where(eq(run.instanceId, 'going'));
        await expect(readingView()).resolves.toMatchObject({ isComing: false });
    });
});
