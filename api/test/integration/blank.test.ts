import { type Day, type Moment, momentOf } from '@news/shared';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { addFollows } from '../helpers';
import { close, item, readingView, sources } from '../reading-view';

// Why a reader who follows something has nothing at all to be shown. Ada followed the paper an hour ago.

function minutesAgo(minutes: number): Moment {
    return momentOf(new Date(Date.now() - minutes * 60_000));
}

const DID = { feeds: 1, failedFeeds: [], newItems: 0, scored: 0, unscored: 0, stopped: [], pagesAsked: 0 };

/** A run begun by hand `began` minutes ago, which did `summary`, or is still to finish when that is null. */
async function run(began: number, summary: object | null, error: string | null = null): Promise<void> {
    const at = minutesAgo(began);
    await orm(env.DB)
        .insert(schema.run)
        .values({
            instanceId: crypto.randomUUID(),
            startedBy: 'reader',
            createdAt: at,
            updatedAt: at,
            finishedAt: summary === null ? null : at,
            summary: summary === null ? null : JSON.stringify(summary),
            error,
        });
}

beforeEach(async () => {
    await sources([]);
    await addFollows('ada', { sourceId: 1, createdAt: minutesAgo(60), updatedAt: minutesAgo(60) });
});

describe('why the reading view is blank', () => {
    it('is that no run has begun', async () => {
        await expect(readingView()).resolves.toMatchObject({ blank: 'waiting' });
    });

    it('is that none has begun since the reader followed their latest source', async () => {
        await run(30, DID);
        await expect(readingView()).resolves.toMatchObject({ blank: 'nothing' });

        await addFollows('ada', { sourceId: 2 });

        await expect(readingView()).resolves.toMatchObject({ blank: 'waiting' });
    });

    it('is that one is going on', async () => {
        await run(1, null);

        await expect(readingView()).resolves.toMatchObject({ blank: 'checking' });
    });

    it.for([
        { how: 'stopped', summary: DID, error: 'the database is away' },
        {
            how: 'had no answer from any source of theirs',
            summary: { ...DID, failedFeeds: [{ source: 'Paper', error: '503', lastCollected: null }] },
            error: null,
        },
    ])('is that the latest $how', async ({ summary, error }) => {
        await run(30, summary, error);

        await expect(readingView()).resolves.toMatchObject({ blank: 'failed' });
    });

    it('is that the latest left something of theirs unscored, and not that it left another reader’s', async () => {
        const database = orm(env.DB);
        await run(30, { ...DID, scored: 3, unscored: 1 });
        const piece = { title: 'A piece', publishedOn: '2026-12-07' as Day };
        await addFollows('grace', { sourceId: 2 });
        await database
            .insert(schema.item)
            .values({ ...piece, id: 'aaaaaaaaa2', sourceId: 2, link: 'https://channel.example/2' });
        await expect(readingView()).resolves.toMatchObject({ blank: 'nothing' });

        await database
            .insert(schema.item)
            .values({ ...piece, id: 'aaaaaaaaa1', sourceId: 1, link: 'https://paper.example/1' });

        await expect(readingView()).resolves.toMatchObject({ blank: 'failed' });
    });

    it("is not that another reader's source failed", async () => {
        await run(30, { ...DID, failedFeeds: [{ source: 'Channel', error: '503', lastCollected: null }] });

        await expect(readingView()).resolves.toMatchObject({ blank: 'nothing' });
    });

    it.for([
        { what: 'made the cut', score: 90 },
        { what: 'was left out', score: 10 },
    ])('is not said when something $what', async ({ score }) => {
        await item('aaaaaaaaa1', 1, score);

        await expect(readingView()).resolves.toMatchObject({ blank: null });
    });

    it('is not said to one who has closed everything, nor to one who follows nothing', async () => {
        await item('aaaaaaaaa1', 1, 90);
        await close('aaaaaaaaa1', 1);

        await expect(readingView()).resolves.toMatchObject({ items: [], blank: null });
        await expect(readingView('grace')).resolves.toMatchObject({ setup: 'sources', blank: null });
    });
});
