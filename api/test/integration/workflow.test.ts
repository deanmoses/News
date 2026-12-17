import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import worker from '../../src/index';
import { addFollows } from '../helpers';
import { MODEL, modelAnswer } from '../model';
import { feedAnswer } from '../rss';
import { watch } from '../workflows';

describe('the daily run', () => {
    it('is a Workflow the cron trigger starts, which fetches, backs up and has a run of their own score for each user', async () => {
        const database = orm(env.DB);
        await database
            .insert(schema.source)
            .values({ id: 1, name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read' });
        // Two users of one feed: each is scored for, in steps of their own.
        await addFollows('ada', { sourceId: 1 });
        await addFollows('grace', { sourceId: 1 });
        await database
            .insert(schema.preferencesVersion)
            .values({ username: 'ada', id: 1, note: 'test', snapshot: '{}' });
        const asked: string[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            const request = new Request(input, init);
            asked.push(request.url);
            if (request.url === 'https://paper.example/feed') {
                return feedAnswer('Paper', [{ title: 'A bridge', link: 'https://paper.example/bridge' }]);
            }
            if (request.url === MODEL) {
                return modelAnswer(request);
            }
            return new Response('', { status: 404 });
        });
        await using runs = await watch(env.PIPELINE);

        await worker.scheduled(createScheduledController({ cron: '0 13 * * *' }), env);

        const [daily] = await runs.get();
        await daily?.waitForStatus('complete');
        await expect(daily?.getOutput()).resolves.toStrictEqual({
            feeds: 1,
            freshFeeds: 0,
            unchangedFeeds: 0,
            failedFeeds: [],
            itemsStored: 1,
            brought: [1],
            appleIdsFound: 0,
            podcastsAsked: 0,
            appleLinksFound: 0,
            appleFailed: [],
            settingsBackedUp: expect.any(String) as string,
            runsStarted: ['ada', 'grace'],
        });
        const [, ...theirs] = await runs.get();
        expect(theirs).toHaveLength(2);
        for (const run of theirs) {
            await run.waitForStatus('complete');
        }
        await expect(theirs[0]?.getOutput()).resolves.toMatchObject({
            feeds: 1,
            failedFeeds: [],
            newItems: 1,
            scored: 1,
            unscored: 0,
            stopped: [],
            inputTokens: 100,
            cacheWriteTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 20,
            groupingAsked: 0,
            clustersAdded: 0,
            itemsGrouped: 0,
            groupingStopped: null,
            groupingInputTokens: 0,
            groupingOutputTokens: 0,
            appleFailed: [],
        });
        // The feed and the article are everyone's, and each is asked for once.
        expect(asked.filter((url) => url === 'https://paper.example/feed')).toHaveLength(1);
        expect(asked.filter((url) => url === 'https://paper.example/bridge')).toHaveLength(1);
        expect(asked.filter((url) => url.startsWith('https://api.anthropic.com/'))).toHaveLength(2);
        const { score } = schema;
        await expect(database.select().from(score).orderBy(score.username).all()).resolves.toMatchObject([
            { username: 'ada', score: 80 },
            { username: 'grace', score: 80 },
        ]);
        const scheduled = { startedBy: 'schedule', cron: '0 13 * * *', error: null };
        await expect(database.select().from(schema.run).orderBy(schema.run.id).all()).resolves.toMatchObject([
            { ...scheduled, username: null },
            { ...scheduled, username: 'ada' },
            { ...scheduled, username: 'grace' },
        ]);
        const backup = await env.BACKUP.get('latest/ada/settings.json');
        await expect(backup?.json()).resolves.toMatchObject({
            sources: [{ name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read', cadence: 'weekly' }],
        });
    });
});
