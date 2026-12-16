import { type Day, type Moment, momentOf } from '@news/shared';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { keepFailure } from '../../src/pipeline/retries';
import { addFollows, addUser } from '../helpers';
import { close, item, readingView, sources, write } from '../reading-view';

// Why a user who follows something has nothing at all to be shown. Ada followed the paper an hour ago.

function minutesAgo(minutes: number): Moment {
    return momentOf(new Date(Date.now() - minutes * 60_000));
}

const DID = {
    newItems: 0,
    scored: 0,
    unscored: 0,
    stopped: [],
    groupingStopped: null,
    pagesAsked: 0,
};

/** A run ada began `began` minutes ago, which did `summary`, or is still to finish when that is null. */
async function run(began: number, summary: object | null, error: string | null = null): Promise<void> {
    const at = minutesAgo(began);
    await orm(env.DB)
        .insert(schema.run)
        .values({
            instanceId: crypto.randomUUID(),
            username: 'ada',
            startedBy: 'user',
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

    it('is that none has begun since the user followed their latest source', async () => {
        await run(30, DID);
        await expect(readingView()).resolves.toMatchObject({ blank: 'nothing' });

        await addFollows('ada', { sourceId: 2 });

        await expect(readingView()).resolves.toMatchObject({ blank: 'waiting' });
    });

    it('is that one is going on', async () => {
        await run(1, null);

        await expect(readingView()).resolves.toMatchObject({ blank: 'checking' });
    });

    it('is that the latest stopped', async () => {
        await run(30, DID, 'the database is away');

        await expect(readingView()).resolves.toMatchObject({ blank: 'failed' });
    });

    it('is that no source of theirs answers, and not that one of them does not', async () => {
        const database = orm(env.DB);
        await addFollows('ada', { sourceId: 2, createdAt: minutesAgo(60), updatedAt: minutesAgo(60) });
        await run(30, DID);
        const failure = { error: 'HTTP 503', mayPass: true, now: new Date() };

        await keepFailure(database, { sourceId: 1, subject: 'feed' }, failure);
        await expect(readingView()).resolves.toMatchObject({ blank: 'nothing' });

        await keepFailure(database, { sourceId: 2, subject: 'feed' }, failure);
        await expect(readingView()).resolves.toMatchObject({ blank: 'failed' });
    });

    it('is that the latest left something of theirs unscored, and not that it left another user’s', async () => {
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

        // Nor is one who closed everything welcomed as if new, once they follow nothing.
        await orm(env.DB).update(schema.follow).set({ active: false, inactiveReason: 'Enough.' });
        await expect(readingView()).resolves.toMatchObject({ items: [], setup: null, blank: null });
    });

    it('is that a check is going on, though it began before the user followed their latest source', async () => {
        await run(1, null);
        await addFollows('ada', { sourceId: 2 });

        await expect(readingView()).resolves.toMatchObject({ blank: 'checking' });
    });

    it('is that the first news is being scored, until all of it is', async () => {
        const database = orm(env.DB);
        await database
            .insert(schema.run)
            .values({ instanceId: 'going', username: 'ada', startedBy: 'user', createdAt: minutesAgo(1) });
        await item('aaaaaaaaa1', 1, 90);
        const second = { id: 'aaaaaaaaa2', sourceId: 1, title: 'Second', link: 'https://paper.example/2' };
        await database.insert(schema.item).values({ ...second, publishedOn: '2026-12-07' as Day });
        await expect(readingView()).resolves.toMatchObject({ items: [], blank: 'checking' });

        // One who had news before keeps it while more is scored.
        const at = minutesAgo(30);
        await database.update(schema.score).set({ createdAt: at });
        await expect(readingView()).resolves.toMatchObject({ items: [{ id: 'aaaaaaaaa1' }], blank: null });

        await database.update(schema.score).set({ createdAt: schema.NOW, updatedAt: schema.NOW });
        await database.delete(schema.item).where(eq(schema.item.id, second.id));
        await expect(readingView()).resolves.toMatchObject({ items: [{ id: 'aaaaaaaaa1' }], blank: null });
    });

    describe('to one who follows only people', () => {
        const GRACES = 'aaaaaaaaa9';

        beforeEach(async () => {
            await addUser('joan');
            await item(GRACES, 1, 90, { users: ['grace'] });
            await orm(env.DB)
                .insert(schema.userFollow)
                .values({ username: 'joan', followed: 'grace', createdAt: minutesAgo(60), updatedAt: minutesAgo(60) });
        });

        it('is that those have read nothing, or that no check has brought what they read', async () => {
            await expect(readingView('joan')).resolves.toMatchObject({ setup: 'preferences', blank: 'unread' });

            await write('PUT', { ids: [GRACES], state: 'skipped' }, 'grace');
            await expect(readingView('joan')).resolves.toMatchObject({ setup: 'preferences', blank: 'unread' });

            await write('PUT', { ids: [GRACES], state: 'read' }, 'grace');
            await expect(readingView('joan')).resolves.toMatchObject({ setup: 'preferences', blank: 'waiting' });
        });

        it('is not said, nor are they welcomed again, once they have closed what those read', async () => {
            await write('PUT', { ids: [GRACES], state: 'read' }, 'grace');
            const { score } = schema;
            const theirs = await orm(env.DB).select().from(score).where(eq(score.username, 'grace'));
            await orm(env.DB)
                .insert(score)
                .values(theirs.map((row) => ({ ...row, username: 'joan', throughPeople: true })));
            await expect(readingView('joan')).resolves.toMatchObject({ items: [{ id: GRACES }], blank: null });

            await write('PUT', { ids: [GRACES], state: 'read' }, 'joan');
            await expect(readingView('joan')).resolves.toMatchObject({ items: [], setup: 'preferences', blank: null });

            await orm(env.DB).delete(schema.userFollow);
            await expect(readingView('joan')).resolves.toMatchObject({ items: [], setup: null, blank: null });
        });
    });
});
