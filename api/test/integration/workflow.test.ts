import { createScheduledController, introspectWorkflow } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import worker from '../../src/index';

const FEED = `<?xml version="1.0"?><rss version="2.0"><channel><title>Paper</title><item><title>A bridge</title>
<link>https://paper.example/bridge</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;

describe('the daily run', () => {
    it('is a Workflow the cron trigger starts, which fetches, scores, groups, pictures and backs up', async () => {
        const database = orm(env.DB);
        await database
            .insert(schema.source)
            .values({ id: 1, name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read' });
        await database.insert(schema.preferencesVersion).values({ id: 1, note: 'test', snapshot: '{}' });
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            const request = new Request(input, init);
            if (request.url === 'https://paper.example/feed') {
                return new Response(FEED, { headers: { 'Content-Type': 'application/rss+xml' } });
            }
            if (request.url === 'https://api.anthropic.com/v1/messages') {
                const [item] = await database.select({ id: schema.item.id }).from(schema.item).all();
                const items = [{ id: item?.id, score: 80, category: 'keep', topic: 'Science', reason: 'A reason.' }];
                return Response.json({
                    type: 'message',
                    role: 'assistant',
                    stop_reason: 'end_turn',
                    content: [{ type: 'text', text: JSON.stringify({ items }) }],
                    usage: { input_tokens: 100, output_tokens: 20 },
                });
            }
            return new Response('', { status: 404 });
        });
        await using runs = await introspectWorkflow(env.PIPELINE);

        await worker.scheduled(createScheduledController({ cron: '0 13 * * *' }), env);

        const [run] = await runs.get();
        await run?.waitForStatus('complete');
        await expect(run?.getOutput()).resolves.toStrictEqual({
            feeds: 1,
            unchangedFeeds: 0,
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
            storiesAdded: 0,
            itemsGrouped: 0,
            groupingStopped: null,
            groupingInputTokens: 0,
            groupingOutputTokens: 0,
            appleIdsFound: 0,
            podcastsAsked: 0,
            appleLinksFound: 0,
            appleFailed: [],
            pagesAsked: 1,
            imagesFound: 0,
            sitesAsked: 1,
            iconsFound: 0,
        });
        await expect(database.select().from(schema.score).all()).resolves.toMatchObject([{ score: 80 }]);
        await expect(database.select().from(schema.run).all()).resolves.toMatchObject([
            { startedBy: 'schedule', cron: '0 13 * * *', error: null },
        ]);
        const backup = await env.BACKUP.get('latest/settings.json');
        await expect(backup?.json()).resolves.toMatchObject({
            sources: [{ name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read', cadence: 'weekly' }],
        });
    });
});
