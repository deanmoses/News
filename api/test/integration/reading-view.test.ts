import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { call } from '../helpers';
import { APPLE_SHOW, daysAgo, item, readingView, sources, write } from '../reading-view';

describe('GET /api/reading-view', () => {
    beforeEach(async () => sources());

    it('refuses anyone but the user', async () => {
        const response = await call('/api/reading-view');

        expect(response.status).toBe(401);
    });

    it('answers every item that made the cut, best first, as the tabs show it', async () => {
        await item('aaaaaaaaa1', 1, 90, { summary: 'A summary. The post A title appeared first on Paper.' });
        await item('aaaaaaaaa2', 2, 95);
        await item('aaaaaaaaa3', 3, 60);
        await item('aaaaaaaaa4', 1, 20);
        const { items } = await readingView();

        expect(items.map((shown) => [shown.id, shown.tab])).toStrictEqual([
            ['aaaaaaaaa2', 'watch'],
            ['aaaaaaaaa1', 'read'],
            ['aaaaaaaaa3', 'listen'],
        ]);
        expect(items[1]).toStrictEqual({
            id: 'aaaaaaaaa1',
            ids: ['aaaaaaaaa1'],
            tab: 'read',
            link: 'https://paper.example/aaaaaaaaa1',
            title: 'Title of aaaaaaaaa1',
            summary: 'A summary.',
            why: 'Reason for aaaaaaaaa1',
            source: 'Paper',
            readBy: [],
            publishedOn: '2026-12-07',
            image: null,
            icon: '/api/icon/paper.example',
            also: [],
        });
    });

    it('links a podcast episode only to Apple Podcasts, and holds one back until it is found there', async () => {
        await item('aaaaaaaaa1', 3, 90);
        await item('aaaaaaaaa2', 3, 80, { appleLink: null });
        await item('aaaaaaaaa3', 3, 20);
        await item('aaaaaaaaa4', 3, 20, { appleLink: null });
        const { items, leftOut } = await readingView();

        expect(items.map((shown) => shown.link)).toStrictEqual([`${APPLE_SHOW}?i=aaaaaaaaa1`]);
        expect(leftOut.flatMap((group) => group.items.map((shown) => shown.link))).toStrictEqual([
            `${APPLE_SHOW}?i=aaaaaaaaa3`,
        ]);
    });

    it('opens the show’s page for an episode Apple has not listed in two days, once the show is known', async () => {
        await item('aaaaaaaaa1', 3, 90, { appleLink: null, seenAt: daysAgo(3) });
        await item('aaaaaaaaa2', 3, 80, { appleLink: null, seenAt: daysAgo(1) });
        expect((await readingView()).items).toStrictEqual([]);

        await orm(env.DB).update(schema.source).set({ applePodcastsId: 1_000_000_001 }).where(eq(schema.source.id, 3));

        expect((await readingView()).items).toMatchObject([
            { id: 'aaaaaaaaa1', link: 'https://podcasts.apple.com/podcast/id1000000001' },
        ]);
    });

    it('lets an item fade off once it has waited long past its source cadence', async () => {
        await item('aaaaaaaaa1', 1, 90, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa2', 1, 90, { seenAt: daysAgo(20) });
        const { items } = await readingView();

        expect(items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa2']);
    });

    it('leaves out a YouTube Short collected before Shorts were left out of feeds', async () => {
        await item('aaaaaaaaa1', 2, 90, { link: 'https://www.youtube.com/shorts/abc123' });
        await item('aaaaaaaaa2', 2, 20, { link: 'https://www.youtube.com/shorts/def456' });
        await item('aaaaaaaaa3', 2, 80, { link: 'https://www.youtube.com/watch?v=abc123' });
        const { items, leftOut } = await readingView();

        expect(items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa3']);
        expect(leftOut).toStrictEqual([]);
    });

    it('names no icon for a site that has none', async () => {
        await item('aaaaaaaaa1', 2, 90);
        await item('aaaaaaaaa2', 3, 80);
        const { items } = await readingView();

        expect(items.map((shown) => shown.icon)).toStrictEqual([null, null]);
    });

    it('leaves out of both lists an item too old to make the cut however it scored', async () => {
        await item('aaaaaaaaa1', 1, 20, { seenAt: daysAgo(200) });
        await item('aaaaaaaaa2', 1, 20, { seenAt: daysAgo(100) });
        const { leftOut } = await readingView();

        expect(leftOut.flatMap((group) => group.items.map((shown) => shown.link))).toStrictEqual([
            'https://paper.example/aaaaaaaaa2',
        ]);
    });

    it('lists what was left out by reason: lower ranked first, other last, the commonest first between', async () => {
        await item('aaaaaaaaa1', 1, 10, { category: 'Opinion or column' });
        await item('aaaaaaaaa2', 1, 30, { category: 'Markets and finance' });
        await item('aaaaaaaaa3', 1, 40, { category: 'Markets and finance' });
        await item('aaaaaaaaa4', 1, 20, { category: 'Other' });
        await item('aaaaaaaaa5', 1, 25, { category: 'Other' });
        await item('aaaaaaaaa6', 1, 25, { category: 'Other' });
        await item('aaaaaaaaa7', 1, 45, { category: 'Lower ranked' });
        const { items, leftOut } = await readingView();

        expect(items).toStrictEqual([]);
        expect(leftOut.map((group) => [group.reason, group.items.length])).toStrictEqual([
            ['Lower ranked', 1],
            ['Markets and finance', 2],
            ['Opinion or column', 1],
            ['Other', 3],
        ]);
        expect(leftOut[1]?.items.map((left) => left.title)).toStrictEqual([
            'Title of aaaaaaaaa3',
            'Title of aaaaaaaaa2',
        ]);
    });

    it('says why each item was left out, and links a duplicate to the item that covers it better, even once read', async () => {
        await item('aaaaaaaaa1', 1, 80);
        await item('aaaaaaaaa2', 1, 45, { category: 'Duplicate', reason: '', duplicateOf: 'aaaaaaaaa1' });
        await item('aaaaaaaaa3', 1, 40, { category: 'Other', reason: 'A short video clip.' });
        await item('aaaaaaaaa4', 1, 30, { category: 'Other', reason: 'Other' });
        await item('aaaaaaaaa5', 1, 20, { category: 'Duplicate', reason: '', duplicateOf: 'gone000000' });
        await write('PUT', { ids: ['aaaaaaaaa1'], state: 'read' });
        const { leftOut } = await readingView();

        expect(
            leftOut.flatMap((group) => group.items).map(({ why, duplicateOf }) => ({ why, duplicateOf })),
        ).toStrictEqual([
            {
                why: '',
                duplicateOf: {
                    link: 'https://paper.example/aaaaaaaaa1',
                    title: 'Title of aaaaaaaaa1',
                    source: 'Paper',
                },
            },
            { why: '', duplicateOf: null },
            { why: 'A short video clip.', duplicateOf: null },
            { why: '', duplicateOf: null },
        ]);
    });

    it('lists what aged out under lower ranked, best scored first by the score it was given, with no reason', async () => {
        await item('aaaaaaaaa1', 1, 70, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa2', 1, 90, { seenAt: daysAgo(100) });
        await item('aaaaaaaaa3', 1, 90, { seenAt: daysAgo(5) });
        await item('aaaaaaaaa4', 1, 45, { category: 'Lower ranked' });
        await item('aaaaaaaaa5', 1, 30, { category: 'Opinion or column' });
        await item('aaaaaaaaa6', 1, 80, { seenAt: daysAgo(60) });
        await write('PUT', { ids: ['aaaaaaaaa6'], state: 'skipped' });
        const { items, leftOut } = await readingView();

        expect(items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa3']);
        expect(leftOut.map((group) => group.reason)).toStrictEqual(['Lower ranked', 'Aged out', 'Opinion or column']);
        expect(leftOut[1]?.items).toStrictEqual([
            expect.objectContaining({ id: 'aaaaaaaaa2', ids: ['aaaaaaaaa2'], why: '', duplicateOf: null }),
            expect.objectContaining({ id: 'aaaaaaaaa1', ids: ['aaaaaaaaa1'], why: '', duplicateOf: null }),
        ]);
    });

    it('lists a cluster that aged out once, and not while a version of it still makes the cut or is closed', async () => {
        await item('aaaaaaaaa1', 1, 70, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa2', 2, 90, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa3', 1, 80, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa4', 2, 80, { seenAt: daysAgo(5) });
        await item('aaaaaaaaa5', 1, 80, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa6', 2, 80, { seenAt: daysAgo(60) });
        const database = orm(env.DB);
        await database.insert(schema.cluster).values([1, 2, 3].map((id) => ({ id, label: `Story ${String(id)}` })));
        await database.insert(schema.clusterItem).values([
            { itemId: 'aaaaaaaaa1', clusterId: 1 },
            { itemId: 'aaaaaaaaa2', clusterId: 1 },
            { itemId: 'aaaaaaaaa3', clusterId: 2 },
            { itemId: 'aaaaaaaaa4', clusterId: 2 },
            { itemId: 'aaaaaaaaa5', clusterId: 3 },
            { itemId: 'aaaaaaaaa6', clusterId: 3 },
        ]);
        await write('PUT', { ids: ['aaaaaaaaa6'], state: 'read' });
        const { leftOut } = await readingView();

        expect(
            leftOut.map(({ reason, items: left }) => [reason, left.map(({ id, ids }) => ({ id, ids }))]),
        ).toStrictEqual([['Aged out', [{ id: 'aaaaaaaaa2', ids: ['aaaaaaaaa1', 'aaaaaaaaa2'] }]]]);
    });

    it('keeps a closed cluster out of the tabs when a version joins it later, even once the closed one has aged out', async () => {
        await item('aaaaaaaaa1', 1, 90, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa2', 2, 80);
        const database = orm(env.DB);
        await database.insert(schema.cluster).values({ id: 1, label: 'A story' });
        await database.insert(schema.clusterItem).values([
            { itemId: 'aaaaaaaaa1', clusterId: 1 },
            { itemId: 'aaaaaaaaa2', clusterId: 1 },
        ]);
        await write('PUT', { ids: ['aaaaaaaaa1'], state: 'read' });
        const { items, leftOut } = await readingView();

        expect(items).toStrictEqual([]);
        expect(leftOut).toStrictEqual([]);
    });

    it('lists no left-out item the user has closed, until it is restored', async () => {
        await item('aaaaaaaaa1', 1, 10);
        await item('aaaaaaaaa2', 1, 30);
        await write('PUT', { ids: ['aaaaaaaaa1'], state: 'read' });
        const after = await readingView();
        await write('DELETE', { ids: ['aaaaaaaaa1'] });
        const back = await readingView();

        expect(after.leftOut.flatMap((group) => group.items.map((left) => left.id))).toStrictEqual(['aaaaaaaaa2']);
        expect(back.leftOut.flatMap((group) => group.items.map((left) => left.id))).toStrictEqual([
            'aaaaaaaaa2',
            'aaaaaaaaa1',
        ]);
    });
});
