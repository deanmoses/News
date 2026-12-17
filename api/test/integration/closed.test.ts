import { CLOSED, type Closed, type ItemState, type Moment, type SourceKind } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { call, callAsUser } from '../helpers';
import { APPLE_SHOW, close, item, sources } from '../reading-view';

async function closed(state: ItemState = 'read', tab: SourceKind = 'read', before?: string): Promise<Closed> {
    const query = new URLSearchParams(before === undefined ? { state, tab } : { state, tab, before });
    const response = await callAsUser(`/api/closed?${query.toString()}`);
    return valibot.parse(CLOSED, await response.json());
}

describe('GET /api/closed', () => {
    beforeEach(async () => sources());

    it('refuses anyone but the user', async () => {
        const response = await call('/api/closed');

        expect(response.status).toBe(401);
    });

    it('links a podcast episode only to Apple Podcasts, and lists none it is not found there', async () => {
        await item('aaaaaaaaa1', 3, 90);
        await item('aaaaaaaaa2', 3, 90, { appleLink: null });
        await close('aaaaaaaaa1', 1);
        await close('aaaaaaaaa2', 2);
        const { items } = await closed('read', 'listen');

        expect(items.map(({ link }) => link)).toStrictEqual([`${APPLE_SHOW}?i=aaaaaaaaa1`]);
    });

    it('answers what was read apart from what was not, each the latest first, and nothing still open', async () => {
        await item('aaaaaaaaa1', 1, 90);
        await item('aaaaaaaaa2', 2, 80);
        await item('aaaaaaaaa3', 3, 70);
        await item('aaaaaaaaa4', 1, 60);
        await close('aaaaaaaaa1', 1);
        await close('aaaaaaaaa2', 2, 'skipped');
        await close('aaaaaaaaa4', 3);
        const read = await closed('read');
        const { items, next } = await closed('skipped', 'watch');

        expect(read.items.map(({ id, state }) => [id, state])).toStrictEqual([
            ['aaaaaaaaa4', 'read'],
            ['aaaaaaaaa1', 'read'],
        ]);
        expect(items).toStrictEqual([
            {
                id: 'aaaaaaaaa2',
                ids: ['aaaaaaaaa2'],
                tab: 'watch',
                link: 'https://channel.example/aaaaaaaaa2',
                title: 'Title of aaaaaaaaa2',
                source: 'Channel',
                readBy: [],
                publishedOn: '2026-12-07',
                state: 'skipped',
                closedAt: '2026-12-10T08:00:02.000Z',
            },
        ]);
        expect(next).toBeNull();
    });

    it('still answers an item too old to make the cut', async () => {
        await item('aaaaaaaaa1', 1, 90, { seenAt: '2020-01-01T00:00:00.000Z' as Moment });
        await close('aaaaaaaaa1', 1);
        const { items } = await closed();

        expect(items.map(({ id }) => id)).toStrictEqual(['aaaaaaaaa1']);
    });

    it('answers a cluster once in each tab, as its best scored version there, with every version to restore', async () => {
        await item('aaaaaaaaa1', 1, 70);
        await item('aaaaaaaaa2', 1, 80);
        await item('aaaaaaaaa4', 2, 90);
        await item('aaaaaaaaa3', 1, 60);
        const database = orm(env.DB);
        await database.insert(schema.cluster).values({ id: 1, label: 'A story' });
        await database.insert(schema.clusterItem).values([
            { itemId: 'aaaaaaaaa1', clusterId: 1 },
            { itemId: 'aaaaaaaaa2', clusterId: 1 },
            { itemId: 'aaaaaaaaa4', clusterId: 1 },
        ]);
        await close('aaaaaaaaa1', 1);
        await close('aaaaaaaaa2', 1);
        await close('aaaaaaaaa4', 1);
        await close('aaaaaaaaa3', 2);
        const articles = await closed();
        const videos = await closed('read', 'watch');
        const ids = ['aaaaaaaaa1', 'aaaaaaaaa2', 'aaaaaaaaa4'];

        expect(articles.items.map((each) => [each.id, each.ids])).toStrictEqual([
            ['aaaaaaaaa3', ['aaaaaaaaa3']],
            ['aaaaaaaaa2', ids],
        ]);
        expect(videos.items.map((each) => [each.id, each.ids])).toStrictEqual([['aaaaaaaaa4', ids]]);
    });

    it('names the versions of a cluster that the user closed, one not scored for them included, and no other', async () => {
        await item('aaaaaaaaa1', 1, 90);
        await item('aaaaaaaaa2', 2, 80, { users: ['grace'] });
        await item('aaaaaaaaa3', 3, 70);
        const database = orm(env.DB);
        await database.insert(schema.cluster).values({ id: 1, label: 'A story' });
        await database
            .insert(schema.clusterItem)
            .values(['aaaaaaaaa1', 'aaaaaaaaa2', 'aaaaaaaaa3'].map((itemId) => ({ itemId, clusterId: 1 })));
        await close('aaaaaaaaa1', 1);
        await close('aaaaaaaaa2', 1);
        const { items } = await closed();

        // The third joined the cluster later, so it was never closed and there is nothing of it to restore.
        expect(items.map(({ ids }) => ids)).toStrictEqual([['aaaaaaaaa1', 'aaaaaaaaa2']]);
    });

    it('answers a hundred at a time, and the rest when asked for what came before', async () => {
        const ids = Array.from({ length: 102 }, (_unused, index) => `aaaaaaa${String(index).padStart(3, '0')}`);
        for (const id of ids) {
            await item(id, 1, 90);
        }
        // Two closed in each instant, so that the place in the list has to tell them apart.
        for (const [index, id] of ids.entries()) {
            await close(id, Math.floor(index / 2));
        }
        const first = await closed();
        const second = await closed('read', 'read', first.next ?? '');

        expect(first.items).toHaveLength(100);
        expect(first.items[0]?.id).toBe('aaaaaaa101');
        expect(second.items.map(({ id }) => id)).toStrictEqual(['aaaaaaa001', 'aaaaaaa000']);
        expect(second.next).toBeNull();
    });

    it('refuses a place in the list that is not one', async () => {
        const response = await callAsUser('/api/closed?state=read&tab=read&before=yesterday');

        expect(response.status).toBe(400);
    });

    it.each(['', '?state=closed&tab=read', '?state=read', '?state=read&tab=closed'])(
        'refuses %j, which names no list',
        async (query) => {
            const response = await callAsUser(`/api/closed${query}`);

            expect(response.status).toBe(400);
        },
    );
});
