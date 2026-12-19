import { FOUND, type Found, type Moment } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { call, callAsUser } from '../helpers';
import { APPLE_SHOW, close, item, sources } from '../reading-view';

async function find(query: string): Promise<Found> {
    const response = await callAsUser(`/api/search?${new URLSearchParams({ q: query }).toString()}`);
    return valibot.parse(FOUND, await response.json());
}

describe('GET /api/search', () => {
    beforeEach(async () => sources());

    it('refuses anyone but the user', async () => {
        const response = await call('/api/search?q=bridge');

        expect(response.status).toBe(401);
    });

    it('finds a word in a title, a summary or a source, whatever its case, and only items with every word', async () => {
        await item('aaaaaaaaa1', 1, 90, { title: 'Bridges of the north' });
        await item('aaaaaaaaa2', 1, 80, { summary: 'On a BRIDGE in the south' });
        await item('aaaaaaaaa3', 2, 70, { title: 'Tunnels' });
        const bridges = await find('bridge');
        const northern = await find('  north   bridge ');
        const channel = await find('channel');

        expect(bridges.items.map(({ id }) => id)).toStrictEqual(['aaaaaaaaa1', 'aaaaaaaaa2']);
        expect(bridges.more).toBe(false);
        expect(northern.items.map(({ id }) => id)).toStrictEqual(['aaaaaaaaa1']);
        expect(channel.items.map(({ id }) => id)).toStrictEqual(['aaaaaaaaa3']);
    });

    it("answers in the reading view's sections: what made the cut by score, left out by reason, and what was closed latest first", async () => {
        await item('aaaaaaaaa1', 1, 60, { title: 'Canal open, lower' });
        await item('aaaaaaaaa2', 1, 95, { title: 'Canal skipped' });
        await item('aaaaaaaaa3', 1, 55, { title: 'Canal read' });
        await item('aaaaaaaaa4', 1, 70, { title: 'Canal open, higher' });
        await item('aaaaaaaaa5', 1, 30, {
            title: 'Canal left out',
            category: 'Opinion or column',
            reason: 'A column.',
        });
        await item('aaaaaaaaa6', 1, 99, { title: 'Canal aged out', seenAt: '2020-01-01T00:00:00.000Z' as Moment });
        await item('aaaaaaaaa7', 1, 20, { title: 'Canal left out and read' });
        await item('aaaaaaaaa8', 1, 40, { title: 'Canal again', category: 'Duplicate', duplicateOf: 'aaaaaaaaa4' });
        await item('aaaaaaaaa9', 1, 45, { title: 'Canal lower ranked', category: 'Lower ranked', reason: '' });
        await close('aaaaaaaaa3', 1);
        await close('aaaaaaaaa2', 2, 'skipped');
        await close('aaaaaaaaa7', 3);
        const { items, leftOut, read, skipped, more } = await find('canal');

        expect(items.map(({ id }) => id)).toStrictEqual(['aaaaaaaaa4', 'aaaaaaaaa1']);
        expect(leftOut.map(({ reason, items: left }) => [reason, left.map(({ id, why }) => [id, why])])).toStrictEqual([
            ['Lower ranked', [['aaaaaaaaa9', '']]],
            ['Aged out', [['aaaaaaaaa6', '']]],
            ['Duplicate', [['aaaaaaaaa8', 'Reason for aaaaaaaaa8']]],
            ['Opinion or column', [['aaaaaaaaa5', 'A column.']]],
        ]);
        expect(leftOut[2]?.items[0]?.duplicateOf).toStrictEqual({
            id: 'aaaaaaaaa4',
            link: 'https://paper.example/aaaaaaaaa4',
            title: 'Canal open, higher',
            source: 'Paper',
        });
        expect(read.map(({ id, closedAt }) => [id, closedAt])).toStrictEqual([
            ['aaaaaaaaa7', '2026-12-10T08:00:03.000Z'],
            ['aaaaaaaaa3', '2026-12-10T08:00:01.000Z'],
        ]);
        expect(skipped.map(({ id, state }) => [id, state])).toStrictEqual([['aaaaaaaaa2', 'skipped']]);
        expect(more).toBe(false);
    });

    it('links a podcast episode only to Apple Podcasts, and finds none it is not found there', async () => {
        await item('aaaaaaaaa1', 3, 90, { title: 'Canals' });
        await item('aaaaaaaaa2', 3, 90, { title: 'Canals again', appleLink: null });
        const found = await find('canals');

        expect(found.items.map((shown) => shown.link)).toStrictEqual([`${APPLE_SHOW}?i=aaaaaaaaa1`]);
    });

    it('names no better version that is a podcast episode not found in Apple Podcasts', async () => {
        await item('aaaaaaaaa1', 3, 90, { title: 'Canals', appleLink: null });
        await item('aaaaaaaaa2', 1, 40, { title: 'Canals too', category: 'Duplicate', duplicateOf: 'aaaaaaaaa1' });
        const { leftOut } = await find('canals');

        expect(leftOut.flatMap((group) => group.items)).toMatchObject([{ id: 'aaaaaaaaa2', duplicateOf: null }]);
    });

    it("names every version of a found item's cluster", async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Harbour' });
        await item('aaaaaaaaa2', 2, 90);
        const database = orm(env.DB);
        await database.insert(schema.cluster).values({ id: 1, label: 'A story' });
        await database.insert(schema.clusterItem).values([
            { itemId: 'aaaaaaaaa1', clusterId: 1 },
            { itemId: 'aaaaaaaaa2', clusterId: 1 },
        ]);
        const { items } = await find('harbour');

        expect(items.map(({ id, ids }) => ({ id, ids }))).toStrictEqual([
            { id: 'aaaaaaaaa1', ids: ['aaaaaaaaa1', 'aaaaaaaaa2'] },
        ]);
    });

    it('answers a closed cluster once, as its best scored version that matched', async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Lighthouse, briefly' });
        await item('aaaaaaaaa2', 2, 90, { title: 'Lighthouse, at length' });
        const database = orm(env.DB);
        await database.insert(schema.cluster).values({ id: 1, label: 'A story' });
        await database.insert(schema.clusterItem).values([
            { itemId: 'aaaaaaaaa1', clusterId: 1 },
            { itemId: 'aaaaaaaaa2', clusterId: 1 },
        ]);
        await close('aaaaaaaaa1', 1);
        await close('aaaaaaaaa2', 1);
        const { read } = await find('lighthouse');

        expect(read.map(({ id, ids }) => ({ id, ids }))).toStrictEqual([
            { id: 'aaaaaaaaa2', ids: ['aaaaaaaaa1', 'aaaaaaaaa2'] },
        ]);
    });

    it('answers an open version of a cluster the user closed with that cluster, not as one that made the cut', async () => {
        await item('aaaaaaaaa1', 1, 90, { title: 'Viaduct, the first telling' });
        await item('aaaaaaaaa2', 2, 80, { title: 'Viaduct, told again later' });
        const database = orm(env.DB);
        await database.insert(schema.cluster).values({ id: 1, label: 'A story' });
        await database.insert(schema.clusterItem).values([
            { itemId: 'aaaaaaaaa1', clusterId: 1 },
            { itemId: 'aaaaaaaaa2', clusterId: 1 },
        ]);
        await close('aaaaaaaaa1', 1, 'skipped');
        const { items, skipped } = await find('later');

        expect(items).toStrictEqual([]);
        expect(skipped.map(({ id, ids, closedAt }) => ({ id, ids, closedAt }))).toStrictEqual([
            { id: 'aaaaaaaaa2', ids: ['aaaaaaaaa1', 'aaaaaaaaa2'], closedAt: '2026-12-10T08:00:01.000Z' },
        ]);
    });

    it('takes a percent sign or an underscore as itself', async () => {
        await item('aaaaaaaaa1', 1, 90, { title: 'Up 50% in a year' });
        await item('aaaaaaaaa2', 1, 80, { title: 'Up 500 in a year' });
        const percent = await find('50%');
        const underscore = await find('5_');

        expect(percent.items.map(({ id }) => id)).toStrictEqual(['aaaaaaaaa1']);
        expect(underscore.items).toStrictEqual([]);
    });

    it.each(['', 'a', ' a ', 'x'.repeat(101)])('refuses %j, which is no search', async (query) => {
        const response = await callAsUser(`/api/search?${new URLSearchParams({ q: query }).toString()}`);

        expect(response.status).toBe(400);
    });
});
