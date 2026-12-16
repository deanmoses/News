import { type Moment, momentOf, READING_VIEW, RUNS, type Runs } from '@news/shared';
import { createScheduledController, introspectWorkflow } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import worker from '../../src/index';
import { addFollows, call, callAsUser } from '../helpers';

const CRON = '0 13 * * *';

function rss(title: string): string {
    return `<?xml version="1.0"?><rss version="2.0"><channel><title>Paper</title><item><title>${title}</title>
<link>https://paper.example/${title}</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
}

/** The sites a run asks: one feed, answering as given, and a model that scores every item 80, or refuses the key. */
function world({ feed = 200, key = true }: { feed?: number; key?: boolean } = {}): void {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const request = new Request(input, init);
        if (request.url === 'https://paper.example/feed') {
            return new Response(rss('bridge'), { status: feed, headers: { 'Content-Type': 'application/rss+xml' } });
        }
        if (request.url === 'https://api.anthropic.com/v1/messages') {
            if (!key) {
                const error = { type: 'authentication_error', message: 'invalid x-api-key' };
                return Response.json({ type: 'error', error }, { status: 401 });
            }
            const judgment = {
                form: 'article',
                exclusions: [],
                interests: [],
                topic: 'Science',
                reason: 'A reason.',
                score: 80,
            };
            return Response.json({
                type: 'message',
                role: 'assistant',
                stop_reason: 'end_turn',
                // The run asks about each item alone, and is answered with one judgment.
                content: [{ type: 'text', text: JSON.stringify(judgment) }],
                usage: { input_tokens: 100, output_tokens: 20 },
            });
        }
        return new Response('', { status: 404 });
    });
}

/** A scheduled run, from the cron trigger to its end. */
async function scheduledRun(ending: 'complete' | 'errored' = 'complete', failing?: string): Promise<void> {
    await using runs = await introspectWorkflow(env.PIPELINE);
    await runs.modifyAll(async (modifier) => {
        await modifier.disableRetryDelays();
        if (failing !== undefined) {
            await modifier.mockStepError({ name: failing }, new Error('the database is away'));
        }
    });
    await worker.scheduled(createScheduledController({ cron: CRON }), env);
    const [run] = await runs.get();
    await run?.waitForStatus(ending);
}

async function listed(): Promise<Runs> {
    const response = await callAsUser('/api/runs');
    return valibot.parse(RUNS, await response.json());
}

async function health(): Promise<valibot.InferOutput<typeof READING_VIEW>['run']> {
    const response = await callAsUser('/api/reading-view');
    return valibot.parse(READING_VIEW, await response.json()).run;
}

/** A run's row as it would be after starting `minutesAgo`, finished or not. */
async function row(minutesAgo: number, fields: Partial<typeof schema.run.$inferInsert> = {}): Promise<void> {
    const at = momentOf(new Date(Date.now() - minutesAgo * 60_000));
    await orm(env.DB)
        .insert(schema.run)
        .values({
            instanceId: crypto.randomUUID(),
            startedBy: 'schedule',
            cron: CRON,
            createdAt: at,
            updatedAt: at,
            ...fields,
        });
}

const GOOD = JSON.stringify({
    feeds: 1,
    failedFeeds: [],
    newItems: 0,
    scored: 0,
    unscored: 0,
    stopped: [],
    pagesAsked: 0,
});

beforeEach(async () => {
    const database = orm(env.DB);
    await database
        .insert(schema.source)
        .values({ id: 1, name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read' });
    await addFollows('ada', { sourceId: 1 });
    await database.insert(schema.preferencesVersion).values({ username: 'ada', id: 1, note: 'test', snapshot: '{}' });
});

describe('the record of runs', () => {
    it('needs the user', async () => {
        const responses = await Promise.all([call('/api/runs'), call('/api/runs', { method: 'POST' })]);

        expect(responses.map(({ status }) => status)).toStrictEqual([401, 401]);
    });

    it('says a run in which everything worked was good', async () => {
        world();

        await scheduledRun();

        const { runs, missed } = await listed();
        expect(runs).toMatchObject([
            { startedBy: 'schedule', state: 'good', error: null, feeds: 1, newItems: 1, scored: 1, failedFeeds: [] },
        ]);
        expect(runs[0]?.finishedAt).not.toBeNull();
        expect(missed).toBeNull();
        await expect(health()).resolves.toMatchObject({ health: 'good' });
    });

    it('says a run with a feed that failed was not good, and names the feed', async () => {
        world({ feed: 503 });

        await scheduledRun();

        const { runs } = await listed();
        expect(runs).toMatchObject([
            {
                state: 'failed',
                error: null,
                failedFeeds: [{ source: 'Paper', error: 'HTTP 503', lastCollected: null }],
            },
        ]);
        await expect(health()).resolves.toMatchObject({ health: 'warning' });
    });

    it('says a run whose key the model refused failed, and why, though the Workflow completed', async () => {
        world({ key: false });

        await scheduledRun();

        const [run] = (await listed()).runs;
        expect(run).toMatchObject({ state: 'failed', error: null, scored: 0, unscored: 1 });
        expect(run?.stopped).toStrictEqual(['Anthropic answered 401: invalid x-api-key']);
        await expect(health()).resolves.toMatchObject({ health: 'failed' });
        const asked = vi.mocked(fetch).mock.calls.map(([input, init]) => new Request(input, init).url);
        expect(asked.filter((url) => url.startsWith('https://api.anthropic.com/'))).toHaveLength(1);
    });

    it('records why a run stopped, and what it had done by then', async () => {
        world();

        await scheduledRun('errored', 'choose what to score');

        expect((await listed()).runs).toMatchObject([
            { state: 'failed', error: 'the database is away', feeds: 1, newItems: 1, scored: null },
        ]);
        await expect(health()).resolves.toMatchObject({ health: 'failed' });
    });

    it('records a run nobody wrote a row for as started by hand', async () => {
        world();
        await using runs = await introspectWorkflow(env.PIPELINE);

        await env.PIPELINE.create();
        const [run] = await runs.get();
        await run?.waitForStatus('complete');

        expect((await listed()).runs).toMatchObject([{ startedBy: 'hand', state: 'good' }]);
    });
});

describe('the health of the pipeline', () => {
    it('is nothing before there has been a run', async () => {
        await expect(health()).resolves.toBeNull();
    });

    it('is well while a run that has just started is going', async () => {
        await row(2);

        await expect(health()).resolves.toMatchObject({ health: 'good' });
        expect((await listed()).runs).toMatchObject([{ state: 'running', error: null }]);
    });

    it('is not well once a run has been silent for an hour, and says the run did not finish', async () => {
        await row(61);

        await expect(health()).resolves.toMatchObject({ health: 'failed' });
        const [run] = (await listed()).runs;
        expect(run).toMatchObject({ state: 'failed' });
        expect(run?.error).toMatch(/did not finish|has not finished/v);
    });

    it('is not well when a scheduled run is more than ten minutes overdue', async () => {
        vi.setSystemTime(new Date('2001-06-16T13:11:00Z'));
        const yesterday = '2001-06-15T13:00:00.000Z' as Moment;
        await orm(env.DB)
            .insert(schema.run)
            .values({
                instanceId: 'yesterday',
                startedBy: 'schedule',
                cron: CRON,
                createdAt: yesterday,
                updatedAt: yesterday,
                finishedAt: '2001-06-15T13:00:30.000Z' as Moment,
                summary: GOOD,
            });

        await expect(health()).resolves.toStrictEqual({ at: yesterday, health: 'failed' });
        await expect(listed()).resolves.toMatchObject({
            missed: '2001-06-16T13:00:00.000Z',
            next: '2001-06-17T13:00:00.000Z',
        });

        vi.setSystemTime(new Date('2001-06-16T13:09:00Z'));
        await expect(health()).resolves.toStrictEqual({ at: yesterday, health: 'good' });
        vi.useRealTimers();
    });

    it('is not well when Apple Podcasts gave nothing for a podcast, and names it', async () => {
        await orm(env.DB)
            .insert(schema.source)
            .values({ id: 2, name: 'Show', feedUrl: 'https://show.example/feed', kind: 'listen' });
        await addFollows('ada', { sourceId: 2 });
        const appleFailed = [{ source: 'Show', error: 'HTTP 503' }];
        const summary = JSON.stringify({ ...JSON.parse(GOOD), appleFailed });
        await row(5, { finishedAt: momentOf(new Date()), summary });

        await expect(health()).resolves.toMatchObject({ health: 'warning' });
        await expect(listed()).resolves.toMatchObject({ runs: [{ state: 'failed', appleFailed }] });
    });

    it('goes by the latest run, whatever came before', async () => {
        await row(60, { finishedAt: momentOf(new Date(Date.now() - 59 * 60_000)), error: 'It broke' });
        await row(5, { finishedAt: momentOf(new Date()), summary: GOOD });

        await expect(health()).resolves.toMatchObject({ health: 'good' });
    });
});

describe('what one user is told of a run', () => {
    const DID = {
        ...(JSON.parse(GOOD) as object),
        feeds: 3,
        failedFeeds: [{ source: 'Paper', error: 'HTTP 503', lastCollected: null }],
        appleFailed: [{ source: 'Show', error: 'HTTP 503' }],
        scored: 3,
        unscored: 1,
        stopped: ['refusal: left out "Only of ada"'],
    };

    async function told(username: string): Promise<{ run: Runs['runs'][number] | undefined; health: unknown }> {
        const [runs, view] = await Promise.all(
            ['/api/runs', '/api/reading-view'].map(async (path) => (await callAsUser(path, {}, username)).json()),
        );
        return { run: valibot.parse(RUNS, runs).runs[0], health: valibot.parse(READING_VIEW, view).run?.health };
    }

    beforeEach(async () => {
        await orm(env.DB)
            .insert(schema.source)
            .values({ id: 2, name: 'Channel', feedUrl: 'https://channel.example/feed', kind: 'watch' });
        await addFollows('grace', { sourceId: 2 });
    });

    it('is what went wrong for them, and not what went wrong for another alone', async () => {
        const users = [
            { username: 'ada', scored: 1, unscored: 1, stopped: DID.stopped },
            { username: 'grace', scored: 2, unscored: 0, stopped: [] },
        ];
        await row(5, { finishedAt: momentOf(new Date()), summary: JSON.stringify({ ...DID, users }) });

        await expect(told('ada')).resolves.toMatchObject({
            run: {
                state: 'failed',
                feeds: 1,
                failedFeeds: DID.failedFeeds,
                appleFailed: [],
                scored: 1,
                unscored: 1,
                stopped: DID.stopped,
            },
            health: 'warning',
        });
        await expect(told('grace')).resolves.toMatchObject({
            run: { state: 'good', feeds: 1, failedFeeds: [], appleFailed: [], scored: 2, unscored: 0, stopped: [] },
            health: 'good',
        });
        // One whom the run had nothing to score for.
        await expect(told('joan')).resolves.toMatchObject({ run: { scored: 0, stopped: [] }, health: 'good' });
    });

    it('is that it failed when nothing of theirs could be scored, though others had theirs', async () => {
        const users = [
            { username: 'ada', scored: 3, unscored: 0, stopped: [] },
            { username: 'grace', scored: 0, unscored: 1, stopped: ['overloaded'] },
        ];
        await row(5, { finishedAt: momentOf(new Date()), summary: JSON.stringify({ ...DID, failedFeeds: [], users }) });

        expect([(await told('ada')).health, (await told('grace')).health]).toStrictEqual(['good', 'failed']);
    });

    it('is no title from a run that did not record whose trouble was whose', async () => {
        await row(5, { finishedAt: momentOf(new Date()), summary: JSON.stringify(DID) });

        await expect(told('grace')).resolves.toMatchObject({ run: { stopped: ['refusal: left out an item'] } });
    });
});

describe('a run the user starts', () => {
    it('starts a run as the user, and refuses a second while it is going', async () => {
        world();
        await using runs = await introspectWorkflow(env.PIPELINE);

        const first = await callAsUser('/api/runs', { method: 'POST' });
        const second = await callAsUser('/api/runs', { method: 'POST' });
        const [run] = await runs.get();
        await run?.waitForStatus('complete');

        expect([first.status, second.status]).toStrictEqual([202, 409]);
        expect((await listed()).runs).toMatchObject([{ startedBy: 'user', state: 'good' }]);
    });

    it('is refused beside a long one that Cloudflare says is going, and not beside one that died', async () => {
        world();
        const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
        const answer = vi.mocked(fetch).getMockImplementation() ?? fetch;
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            await released;
            return answer(input, init);
        });
        await using runs = await introspectWorkflow(env.PIPELINE);
        const start = async (): Promise<number> => (await callAsUser('/api/runs', { method: 'POST' })).status;
        await expect(start()).resolves.toBe(202);
        const began = momentOf(new Date(Date.now() - 20 * 60_000));
        await orm(env.DB).update(schema.run).set({ createdAt: began });

        await expect(start()).resolves.toBe(409);
        expect((await listed()).runs).toMatchObject([{ state: 'running', error: null }]);

        release(undefined);
        const [run] = await runs.get();
        await run?.waitForStatus('complete');
        await orm(env.DB).delete(schema.run);
        // No Workflow was ever started for this one.
        await row(20);
        expect((await listed()).runs).toMatchObject([{ state: 'failed' }]);
        await expect(start()).resolves.toBe(202);
    });

    it('scores again the sources it is told to, where a plain run scores only what is new', async () => {
        world();
        const started = async (body?: unknown): Promise<void> => {
            await using runs = await introspectWorkflow(env.PIPELINE);
            const response = await callAsUser('/api/runs', {
                method: 'POST',
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
            expect(response.status).toBe(202);
            const [run] = await runs.get();
            await run?.waitForStatus('complete');
        };

        await started();
        await started();
        await started({ rescore: { sources: [1] } });
        await started({ rescore: 'readingView' });

        const { runs } = await listed();
        expect(runs.map(({ scored }) => scored)).toStrictEqual([1, 1, 0, 1]);
    });

    it.for([
        { name: 'a source that is not one', body: { rescore: { sources: [9] } } },
        { name: 'no sources', body: { rescore: { sources: [] } } },
        { name: 'a scope that is not one', body: { rescore: 'everything' } },
        { name: 'a key it does not know', body: { rescoreSources: ['Paper'] } },
    ])('refuses $name, and starts nothing', async ({ body }) => {
        const response = await callAsUser('/api/runs', { method: 'POST', body: JSON.stringify(body) });

        expect(response.status).toBe(400);
        expect((await listed()).runs).toStrictEqual([]);
    });

    it('says how many items a rescore would score again, before it is asked for', async () => {
        world();
        await scheduledRun();
        const count = async (query: string): Promise<unknown> => {
            const response = await callAsUser(`/api/runs/rescore${query}`);
            return response.status === 200 ? response.json() : response.status;
        };

        await expect(count('?scope=readingView')).resolves.toStrictEqual({ items: 1 });
        await expect(count('?sources=1')).resolves.toStrictEqual({ items: 1 });
        await expect(count('?sources=9')).resolves.toBe(400);
        await expect(count('?scope=all')).resolves.toBe(400);
        await expect(count('')).resolves.toBe(400);

        const [item] = await orm(env.DB).select().from(schema.item).all();
        await orm(env.DB)
            .insert(schema.itemState)
            .values({ username: 'ada', itemId: item?.id ?? '', state: 'skipped' });

        await expect(count('?scope=readingView')).resolves.toStrictEqual({ items: 0 });
        await expect(count('?sources=1')).resolves.toStrictEqual({ items: 1 });
    });

    it('is refused from another site', async () => {
        const response = await callAsUser('/api/runs', {
            method: 'POST',
            headers: { origin: 'https://evil.example' },
        });

        expect(response.status).toBe(403);
    });
});

describe('a run that starts', () => {
    it('settles an earlier run that never said how it ended, and drops rows past ninety days', async () => {
        world();
        await row(60 * 24 * 91, { finishedAt: momentOf(new Date()), summary: GOOD });
        await row(60 * 24);

        await scheduledRun();

        const { runs } = await listed();
        expect(runs).toHaveLength(2);
        expect(runs[1]).toMatchObject({ state: 'failed' });
        expect(runs[1]?.finishedAt).not.toBeNull();
        expect(runs[1]?.error).toContain('did not finish');
    });
});
