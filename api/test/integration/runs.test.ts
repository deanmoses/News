import { type Day, type Moment, momentOf, READING_VIEW, RUNS, type Runs } from '@news/shared';
import { createScheduledController, introspectWorkflow } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import worker from '../../src/index';
import { takeGroupingTurn } from '../../src/pipeline/runs';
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
            // Asked which of several items repeat one another, it says none do.
            const isGrouping = (await request.text()).includes('Here are');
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
                content: [{ type: 'text', text: JSON.stringify(isGrouping ? { groups: [] } : judgment) }],
                usage: { input_tokens: 100, output_tokens: 20 },
            });
        }
        return new Response('', { status: 404 });
    });
}

/** The daily run, from the cron trigger to its end, and then the run it starts for each user, each to its own. */
async function scheduledRun({
    ending = 'complete',
    usersEnding = 'complete',
    failing,
}: {
    ending?: 'complete' | 'errored';
    usersEnding?: 'complete' | 'errored';
    failing?: string;
} = {}): Promise<void> {
    await using runs = await introspectWorkflow(env.PIPELINE);
    await runs.modifyAll(async (modifier) => {
        await modifier.disableRetryDelays();
        if (failing !== undefined) {
            await modifier.mockStepError({ name: failing }, new Error('the database is away'));
        }
    });
    await worker.scheduled(createScheduledController({ cron: CRON }), env);
    const [daily] = await runs.get();
    await daily?.waitForStatus(ending);
    const [, ...theirs] = await runs.get();
    for (const run of theirs) {
        await run.waitForStatus(usersEnding);
    }
}

/** What each request of the sites and the model was for, as its address. */
function asked(): string[] {
    return vi.mocked(fetch).mock.calls.map(([input, init]) => new Request(input, init).url);
}

async function listed(username = 'ada'): Promise<Runs> {
    const response = await callAsUser('/api/runs', {}, username);
    return valibot.parse(RUNS, await response.json());
}

async function health(username = 'ada'): Promise<valibot.InferOutput<typeof READING_VIEW>['run']> {
    const response = await callAsUser('/api/reading-view', {}, username);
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
        expect(asked().filter((url) => url.startsWith('https://api.anthropic.com/'))).toHaveLength(1);
    });

    it('records why a run stopped, and what it had done by then', async () => {
        world();

        await scheduledRun({ usersEnding: 'errored', failing: 'choose what to score' });

        expect((await listed()).runs).toMatchObject([
            { state: 'failed', error: 'the database is away', feeds: 1, newItems: null, scored: null },
        ]);
        await expect(health()).resolves.toMatchObject({ health: 'failed' });
    });

    it('records a run nobody wrote a row for as started by hand', async () => {
        world();
        await using runs = await introspectWorkflow(env.PIPELINE);

        await env.PIPELINE.create({ params: { username: 'ada' } });
        const [run] = await runs.get();
        await run?.waitForStatus('complete');

        expect((await listed()).runs).toMatchObject([{ startedBy: 'hand', state: 'good' }]);
    });

    it('starts nothing by hand for a user who has a run going', async () => {
        world();
        await row(1, { username: 'ada' });
        await using runs = await introspectWorkflow(env.PIPELINE);

        await env.PIPELINE.create({ params: { username: 'ada' } });
        const [run] = await runs.get();
        await run?.waitForStatus('errored');

        expect((await listed()).runs).toMatchObject([{ startedBy: 'schedule', state: 'running' }]);
        expect(asked()).toStrictEqual([]);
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

describe('the daily run', () => {
    beforeEach(async () => {
        await orm(env.DB)
            .insert(schema.source)
            .values({ id: 2, name: 'Channel', feedUrl: 'https://channel.example/feed', kind: 'watch' });
        await addFollows('grace', { sourceId: 1 }, { sourceId: 2 });
    });

    it('asks each feed once, and tells each user what became of theirs on a run of their own', async () => {
        world();

        await scheduledRun();

        expect(asked().filter((url) => url.endsWith('/feed'))).toStrictEqual([
            'https://paper.example/feed',
            'https://channel.example/feed',
        ]);
        expect((await listed('ada')).runs).toMatchObject([
            { startedBy: 'schedule', state: 'good', feeds: 1, newItems: 1, scored: 1, failedFeeds: [] },
        ]);
        expect((await listed('grace')).runs).toMatchObject([
            { state: 'failed', feeds: 2, newItems: 1, scored: 1, failedFeeds: [{ source: 'Channel' }] },
        ]);
        expect([(await health('ada'))?.health, (await health('grace'))?.health]).toStrictEqual(['good', 'warning']);
    });

    it('leaves a user whose own run is going to that, and scores for the others', async () => {
        world();
        await row(1, { username: 'ada', startedBy: 'user', cron: null });

        await scheduledRun();

        expect((await listed('ada')).runs).toMatchObject([{ startedBy: 'user', state: 'running' }]);
        expect((await listed('ada')).missed).toBeNull();
        expect((await listed('grace')).runs).toMatchObject([{ startedBy: 'schedule', scored: 1 }]);
        const scores = await orm(env.DB).select().from(schema.score).all();
        expect(scores.map(({ username }) => username)).toStrictEqual(['grace']);
    });

    it.for([
        { failing: 'fetch and store', runs: [] },
        { failing: 'back up the settings', runs: [{ state: 'good' }] },
    ])('tells every user when its step "$failing" failed', async ({ failing, runs }) => {
        world();

        await scheduledRun({ ending: 'errored', failing });

        // It is listed by when it began, which was before the run it started.
        const failed = { state: 'failed', error: 'the database is away' };
        expect((await listed('ada')).runs).toMatchObject([...runs, failed]);
        await expect(health('ada')).resolves.toMatchObject({ health: 'failed' });
        // A run of theirs that goes well afterwards is how things stand.
        await row(-1 / 60, { username: 'ada', finishedAt: momentOf(new Date()), summary: GOOD });
        await expect(health('ada')).resolves.toMatchObject({ health: 'good' });
        await expect(health('grace')).resolves.toMatchObject({ health: 'failed' });
    });
});

describe('two users with a run each', () => {
    const start = async (username: string): Promise<number> =>
        (await callAsUser('/api/runs', { method: 'POST' }, username)).status;

    beforeEach(async () => {
        await orm(env.DB)
            .insert(schema.source)
            .values({ id: 2, name: 'Channel', feedUrl: 'https://channel.example/feed', kind: 'watch' });
        await addFollows('grace', { sourceId: 2 });
    });

    it('have them go on at once, each fetching and scoring only what is theirs', async () => {
        world();
        const answer = vi.mocked(fetch).getMockImplementation() ?? fetch;
        const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            await released;
            const { url } = new Request(input, init);
            return url === 'https://channel.example/feed'
                ? new Response(rss('lock').replaceAll('paper.example', 'channel.example'))
                : answer(input, init);
        });
        await using runs = await introspectWorkflow(env.PIPELINE);
        await runs.modifyAll(async (modifier) => {
            await modifier.disableRetryDelays();
        });

        await expect(start('ada')).resolves.toBe(202);
        await expect(start('grace')).resolves.toBe(202);
        expect((await listed('ada')).runs).toMatchObject([{ state: 'running' }]);
        expect((await listed('grace')).runs).toMatchObject([{ state: 'running' }]);
        release(undefined);
        for (const run of await runs.get()) {
            await run.waitForStatus('complete');
        }

        for (const username of ['ada', 'grace']) {
            expect((await listed(username)).runs).toMatchObject([
                { startedBy: 'user', state: 'good', feeds: 1, newItems: 1, scored: 1 },
            ]);
        }
        const { item, score } = schema;
        await expect(
            orm(env.DB)
                .select({ username: score.username, title: item.title })
                .from(score)
                .innerJoin(item, eq(item.id, score.itemId))
                .orderBy(score.username)
                .all(),
        ).resolves.toStrictEqual([
            { username: 'ada', title: 'bridge' },
            { username: 'grace', title: 'lock' },
        ]);
    });

    it('are not told of each other’s', async () => {
        await row(5, { username: 'ada', finishedAt: momentOf(new Date()), error: 'It broke' });

        await expect(listed('grace')).resolves.toMatchObject({ runs: [] });
        await expect(health('grace')).resolves.toBeNull();
        await expect(health('ada')).resolves.toMatchObject({ health: 'failed' });
    });

    it('group one at a time, and one whose turn does not come leaves what it scored to the next', async () => {
        world();
        const database = orm(env.DB);
        await database.insert(schema.item).values({
            id: 'aaaaaaaaa1',
            sourceId: 1,
            title: 'canal',
            link: 'https://paper.example/canal',
            publishedOn: '2026-12-07' as Day,
        });
        const run = async (): Promise<void> => {
            await using runs = await introspectWorkflow(env.PIPELINE);
            await runs.modifyAll(async (modifier) => {
                await modifier.disableRetryDelays();
            });
            await expect(start('ada')).resolves.toBe(202);
            const [own] = await runs.get();
            await own?.waitForStatus('complete');
        };
        const unasked = async (): Promise<number> => database.$count(schema.item, eq(schema.item.groupingAsked, false));
        await row(1, { username: 'grace', instanceId: 'hers', isGrouping: true });

        await run();

        expect((await listed('ada')).runs).toMatchObject([
            { state: 'failed', scored: 2, groupingStopped: 'Another run is grouping' },
        ]);
        await expect(unasked()).resolves.toBe(2);

        // Her run ends, and with it her turn.
        await database
            .update(schema.run)
            .set({ finishedAt: momentOf(new Date()) })
            .where(eq(schema.run.instanceId, 'hers'));
        await run();

        expect((await listed('ada')).runs[0]).toMatchObject({ scored: 0, state: 'good' });
        await expect(unasked()).resolves.toBe(0);
        await expect(database.$count(schema.run, eq(schema.run.isGrouping, true))).resolves.toBe(1);
    });

    it('have one turn to group between them, however close together they ask', async () => {
        await row(1, { username: 'ada', instanceId: 'adas' });
        await row(1, { username: 'grace', instanceId: 'graces' });

        const turns = await Promise.allSettled(
            ['adas', 'graces'].map(async (id) => takeGroupingTurn(env, id, true, new Date())),
        );

        // Nothing is there to group, so neither needs one.
        expect(turns).toMatchObject([{ value: false }, { value: false }]);
        await orm(env.DB)
            .insert(schema.item)
            .values(
                ['a', 'b'].map((letter) => ({
                    id: `aaaaaaaaa${letter}`,
                    sourceId: 1,
                    title: letter,
                    link: `https://paper.example/${letter}`,
                    publishedOn: '2026-12-07' as Day,
                })),
            );
        await orm(env.DB)
            .insert(schema.score)
            .values(
                ['a', 'b'].map((letter) => ({
                    username: 'ada',
                    itemId: `aaaaaaaaa${letter}`,
                    score: 80,
                    category: 'keep',
                    topic: 'Science' as const,
                    reason: '',
                    model: 'test',
                    preferencesVersionId: 1,
                })),
            );

        const asking = await Promise.allSettled(
            ['adas', 'graces'].map(async (id) => takeGroupingTurn(env, id, false, new Date())),
        );

        expect(asking.map(({ status }) => status).toSorted()).toStrictEqual(['fulfilled', 'rejected']);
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

    it('is one, of two asked for at the same moment', async () => {
        world();
        await using runs = await introspectWorkflow(env.PIPELINE);

        const responses = await Promise.all([1, 2, 3].map(async () => callAsUser('/api/runs', { method: 'POST' })));
        const all = await runs.get();
        await all[0]?.waitForStatus('complete');

        expect(all).toHaveLength(1);
        expect(responses.map(({ status }) => status).toSorted((one, other) => one - other)).toStrictEqual([
            202, 409, 409,
        ]);
        const refused = responses.find(({ status }) => status === 409);
        await expect(refused?.json()).resolves.toMatchObject({ errorMessage: 'A run is already going' });
        expect(asked().filter((url) => url.startsWith('https://api.anthropic.com/'))).toHaveLength(1);
    });

    it('does not ask a feed that answered within the hour, and scores what waits from it', async () => {
        world();
        const run = async (username: string): Promise<void> => {
            await using runs = await introspectWorkflow(env.PIPELINE);
            await callAsUser('/api/runs', { method: 'POST' }, username);
            const [own] = await runs.get();
            await own?.waitForStatus('complete');
        };

        await run('ada');
        await run('ada');
        await addFollows('grace', { sourceId: 1 });
        await run('grace');

        expect(asked().filter((url) => url === 'https://paper.example/feed')).toHaveLength(1);
        expect((await listed('ada')).runs).toMatchObject([{ state: 'good', feeds: 1, newItems: 0 }, { newItems: 1 }]);
        expect((await listed('grace')).runs).toMatchObject([{ state: 'good', feeds: 1, newItems: 1, scored: 1 }]);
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
        await row(20, { username: 'ada' });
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

        await expect(count('?scope=readingView')).resolves.toStrictEqual({ items: 1, cents: 1 });
        await expect(count('?sources=1')).resolves.toStrictEqual({ items: 1, cents: 1 });
        await expect(count('?sources=9')).resolves.toBe(400);
        await expect(count('?scope=all')).resolves.toBe(400);
        await expect(count('')).resolves.toBe(400);

        const [item] = await orm(env.DB).select().from(schema.item).all();
        await orm(env.DB)
            .insert(schema.itemState)
            .values({ username: 'ada', itemId: item?.id ?? '', state: 'skipped' });

        await expect(count('?scope=readingView')).resolves.toStrictEqual({ items: 0, cents: 0 });
        await expect(count('?sources=1')).resolves.toStrictEqual({ items: 1, cents: 1 });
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
        await row(60 * 24, { username: 'ada' });

        await scheduledRun();

        const { runs } = await listed();
        expect(runs).toHaveLength(2);
        expect(runs[1]).toMatchObject({ state: 'failed' });
        expect(runs[1]?.finishedAt).not.toBeNull();
        expect(runs[1]?.error).toContain('did not finish');
    });
});
