import { type Day, RUNS, type Runs, momentOf } from '@news/shared';
import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import worker from '../../src/index';
import { keepFailure, retriesOf, settle } from '../../src/pipeline/retries';
import { addFollows, callAsUser } from '../helpers';
import { MODEL, modelAnswer } from '../model';
import { siteFeed } from '../rss';
import { watch } from '../workflows';

// What becomes of a feed that fails: it is asked again by itself, and its users are told once it has gone on for days. Ada
// follows the paper and the channel, grace the channel alone.

const DAILY = '0 13 * * *';
const HOURLY = '30 * * * *';
const PAPER = 'https://paper.example/feed';
const CHANNEL = 'https://channel.example/feed';
const DAY = 24 * 60;

function minutesAgo(minutes: number): Date {
    return new Date(Date.now() - minutes * 60_000);
}

let asked: string[] = [];

/** The sites, each answering with a feed of one item or with its status in `failing`, and a model that scores all 80. */
function world(failing: Readonly<Record<string, number>> = {}): void {
    asked = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const request = new Request(input, init);
        if (request.url === MODEL) {
            return modelAnswer(request);
        }
        if (![PAPER, CHANNEL].includes(request.url)) {
            return new Response('', { status: 404 });
        }
        asked.push(request.url);
        return siteFeed(request.url, failing[request.url]);
    });
}

/** Fires a schedule and sees every run that comes of it to its end. Answers whose they were, null for everyone's. */
async function fired(cron: string): Promise<(string | null)[]> {
    const before = await orm(env.DB).select({ id: schema.run.id }).from(schema.run).all();
    await using runs = await watch(env.PIPELINE);
    // A run waits, between tries, for its turn to group.
    await runs.modifyAll(async (run) => {
        await run.disableSleeps();
        await run.disableRetryDelays();
    });
    await worker.scheduled(createScheduledController({ cron }), env);
    for (let all = await runs.get(), seen = 0; seen < all.length; all = await runs.get()) {
        await all[seen]?.waitForStatus('complete');
        seen += 1;
    }
    const after = await orm(env.DB).select().from(schema.run).orderBy(schema.run.id).all();
    return after.slice(before.length).map(({ username }) => username);
}

/** Makes it so that whatever waits to be asked again may be now. */
async function waited(): Promise<void> {
    await orm(env.DB)
        .update(schema.sourceRetry)
        .set({ nextAt: momentOf(minutesAgo(1)) });
}

async function status(username = 'ada'): Promise<Runs> {
    const response = await callAsUser('/api/runs', {}, username);
    return valibot.parse(RUNS, await response.json());
}

beforeEach(async () => {
    await orm(env.DB)
        .insert(schema.source)
        .values([
            { id: 1, name: 'Paper', feedUrl: PAPER, kind: 'read' },
            { id: 2, name: 'Channel', feedUrl: CHANNEL, kind: 'watch' },
        ]);
    await addFollows('ada', { sourceId: 1 }, { sourceId: 2 });
    await addFollows('grace', { sourceId: 2 });
});

describe('the hourly run', () => {
    it('asks only the feeds that failed, and scores what they bring for those who follow them', async () => {
        world({ [PAPER]: 503 });
        await expect(fired(DAILY)).resolves.toStrictEqual([null, 'ada', 'grace']);
        expect(asked).toStrictEqual([PAPER, CHANNEL]);

        world();
        await expect(fired(HOURLY)).resolves.toStrictEqual([]);
        await waited();
        await expect(fired(HOURLY)).resolves.toStrictEqual([null, 'ada']);

        expect(asked).toStrictEqual([PAPER]);
        const scores = await orm(env.DB).select().from(schema.score).all();
        expect(scores.map(({ username }) => username).toSorted()).toStrictEqual(['ada', 'ada', 'grace']);
        await expect(orm(env.DB).select().from(schema.sourceRetry).all()).resolves.toStrictEqual([]);
        await waited();
        await expect(fired(HOURLY)).resolves.toStrictEqual([]);
    });

    it('starts no user’s run for a feed that fails again, and tells nobody of itself', async () => {
        world({ [PAPER]: 503 });
        await fired(DAILY);
        const before = (await status()).runs;
        await waited();

        await expect(fired(HOURLY)).resolves.toStrictEqual([null]);

        expect((await status()).runs).toStrictEqual(before);
    });

    it('does the daily run over when that stopped before it got to the users, and not when it stopped after', async () => {
        world();
        const at = momentOf(new Date());
        const stopped = { startedBy: 'schedule', cron: DAILY, createdAt: at, updatedAt: at, finishedAt: at } as const;
        const { run } = schema;
        await orm(env.DB)
            .insert(run)
            .values({ ...stopped, instanceId: 'daily', error: 'It broke', summary: '{"runsStarted":["ada"]}' });
        await expect(fired(HOURLY)).resolves.toStrictEqual([]);

        await orm(env.DB).update(run).set({ summary: '{}' }).where(eq(run.instanceId, 'daily'));
        await expect(fired(HOURLY)).resolves.toStrictEqual([null, 'ada', 'grace']);
    });

    it('does a daily run that never started, and logs that it was missed', async () => {
        world();
        const at = momentOf(minutesAgo(2 * DAY));
        const { run } = schema;
        await orm(env.DB).insert(run).values({
            instanceId: 'daily',
            startedBy: 'schedule',
            cron: DAILY,
            createdAt: at,
            updatedAt: at,
            finishedAt: at,
            summary: '{"runsStarted":[]}',
        });
        const error = vi.spyOn(console, 'error').mockReturnValue();

        await expect(fired(HOURLY)).resolves.toStrictEqual([null, 'ada', 'grace']);

        expect(error.mock.calls).toStrictEqual([[{ event: 'daily_run_missed', error: 'The daily run did not start' }]]);
    });

    it('is started by an episode Apple may list by now', async () => {
        world();
        await orm(env.DB)
            .insert(schema.source)
            .values({ id: 3, name: 'Show', feedUrl: 'https://show.example/feed', kind: 'listen', applePodcastsId: 7 });
        await addFollows('ada', { sourceId: 3 });
        const episode = { title: 'An episode', link: 'https://show.example/1', publishedOn: '2026-12-07' as Day };
        await orm(env.DB)
            .insert(schema.item)
            .values({ ...episode, id: 'aaaaaaaaa1', sourceId: 3 });

        await expect(fired(HOURLY)).resolves.toStrictEqual([null]);

        await expect(retriesOf(orm(env.DB), 'apple')).resolves.toMatchObject(new Map([[3, { error: 'HTTP 404' }]]));
    });
});

describe('when a feed that failed is asked again', () => {
    const FEED = { sourceId: 1, subject: 'feed' } as const;
    const START = new Date('2026-12-01T13:00:00Z');
    const after = (minutes: number): Date => new Date(START.getTime() + minutes * 60_000);

    /** How many minutes after it failed at `now` the feed may be asked again. */
    async function wait(now: Date, mayPass = true): Promise<number> {
        const database = orm(env.DB);
        await keepFailure(database, FEED, { error: 'It failed', mayPass, now });
        const retry = (await retriesOf(database, 'feed')).get(1);
        return (Date.parse(retry?.nextAt ?? '') - now.getTime()) / 60_000;
    }

    it('is at the next hourly run for a day, and then once a day, until it answers', async () => {
        await expect(wait(START)).resolves.toBeLessThanOrEqual(30);
        await expect(wait(after(DAY - 30))).resolves.toBeLessThanOrEqual(30);
        await expect(wait(after(DAY))).resolves.toBeGreaterThan(23 * 60);

        await settle(orm(env.DB), 1, 'feed');
        await expect(wait(after(2 * DAY))).resolves.toBeLessThanOrEqual(30);
    });

    it('is the next day when the site refused', async () => {
        await expect(wait(START, false)).resolves.toBeGreaterThan(23 * 60);
    });
});

describe('what a user is told is in trouble', () => {
    const fail = async (sourceId: number, minutes: number, error = 'HTTP 403'): Promise<void> => {
        await keepFailure(
            orm(env.DB),
            { sourceId, subject: 'feed' },
            { error, mayPass: false, now: minutesAgo(minutes) },
        );
    };

    it('is a source of theirs that has not answered for three days, and nobody else’s', async () => {
        await fail(1, 3 * DAY + 1);
        await fail(2, 2 * DAY);
        // It is told as it last failed, and since it first did.
        await fail(1, 5, 'HTTP 404');

        const since = momentOf(minutesAgo(3 * DAY + 1)).slice(0, 10);
        await expect(status('ada')).resolves.toMatchObject({
            troubles: [{ source: 'Paper', subject: 'feed', error: 'HTTP 404', since, hasAnswered: false }],
        });
        expect((await status('grace')).troubles).toStrictEqual([]);

        await settle(orm(env.DB), 1, 'feed');
        expect((await status('ada')).troubles).toStrictEqual([]);
    });

    it('is said once for feeds of one name with one trouble', async () => {
        await orm(env.DB)
            .insert(schema.source)
            .values({ id: 3, name: 'Paper', feedUrl: 'https://paper.example/science', kind: 'read' });
        await addFollows('ada', { sourceId: 3 });
        await fail(1, 4 * DAY);
        await fail(3, 4 * DAY);

        expect((await status('ada')).troubles).toHaveLength(1);
    });
});
