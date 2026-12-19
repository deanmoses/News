import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { ORIGIN, call } from '../helpers';
import { item, readingView, sources, write } from '../reading-view';

describe('PUT and DELETE /api/item-state', () => {
    beforeEach(async () => {
        await sources();
        await item('aaaaaaaaa1', 1, 90);
        await item('aaaaaaaaa2', 1, 80);
        await item('aaaaaaaaa3', 2, 70);
    });

    it.each(['read', 'skipped'] as const)('takes an item marked %s out of the tabs, on every device', async (state) => {
        const response = await write('PUT', { ids: ['aaaaaaaaa1'], state });
        const { items } = await readingView();
        const stored = await orm(env.DB).select().from(schema.itemState).all();

        expect(response.status).toBe(204);
        expect(items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa2', 'aaaaaaaaa3']);
        expect(stored).toMatchObject([{ itemId: 'aaaaaaaaa1', state }]);
    });

    it('keeps where the user was when they closed it, the latest time, when that is said', async () => {
        await write('PUT', { ids: ['aaaaaaaaa1'], state: 'read', place: 'left out' });
        await write('PUT', { ids: ['aaaaaaaaa2'], state: 'skipped', place: 'tab' });
        await write('PUT', { ids: ['aaaaaaaaa2'], state: 'skipped', isUndo: true });
        const refused = await write('PUT', { ids: ['aaaaaaaaa3'], state: 'read', place: 'the moon' });
        const { itemState } = schema;
        const stored = await orm(env.DB).select().from(itemState).orderBy(itemState.itemId);

        expect(refused.status).toBe(400);
        expect(stored).toMatchObject([
            { itemId: 'aaaaaaaaa1', place: 'left out' },
            { itemId: 'aaaaaaaaa2', place: null },
        ]);
    });

    it('takes every version of a cluster out of the tabs when one is marked', async () => {
        await orm(env.DB).insert(schema.cluster).values({ id: 1, label: 'A story' });
        await orm(env.DB)
            .insert(schema.clusterItem)
            .values([
                { itemId: 'aaaaaaaaa1', clusterId: 1 },
                { itemId: 'aaaaaaaaa3', clusterId: 1 },
            ]);
        const before = await readingView();
        const [leader] = before.items;
        await write('PUT', { ids: leader?.ids, state: 'read' });
        const after = await readingView();

        expect(before.items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa1', 'aaaaaaaaa2', 'aaaaaaaaa3']);
        expect(after.items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa2']);
    });

    it.each(['tabs', 'left out'])('closes a whole cluster from the %s, and restores it whole', async (from) => {
        await item('aaaaaaaaa4', 1, 20);
        await orm(env.DB).insert(schema.cluster).values({ id: 1, label: 'A story' });
        await orm(env.DB)
            .insert(schema.clusterItem)
            .values([
                { itemId: 'aaaaaaaaa1', clusterId: 1 },
                { itemId: 'aaaaaaaaa4', clusterId: 1 },
            ]);
        const before = await readingView();
        const row = from === 'tabs' ? before.items[0] : before.leftOut[0]?.items[0];
        await write('PUT', { ids: row?.ids, state: 'read' });
        const closed = await readingView();
        await write('DELETE', { ids: row?.ids });
        const restored = await readingView();

        expect(row?.ids).toStrictEqual(['aaaaaaaaa1', 'aaaaaaaaa4']);
        expect(closed.items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa2', 'aaaaaaaaa3']);
        expect(closed.leftOut).toStrictEqual([]);
        // But for its having been done.
        expect(restored).toStrictEqual({ ...before, timesDone: { read: 1, skipped: 0, restore: 1, retract: 0 } });
    });

    it('restores an item when the mark is undone', async () => {
        await write('PUT', { ids: ['aaaaaaaaa1', 'aaaaaaaaa2'], state: 'skipped' });
        const response = await write('DELETE', { ids: ['aaaaaaaaa1'] });
        const { items } = await readingView();

        expect(response.status).toBe(204);
        expect(items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa1', 'aaaaaaaaa3']);
    });

    it('lets a later mark replace an earlier one', async () => {
        await write('PUT', { ids: ['aaaaaaaaa1'], state: 'skipped' });
        await write('PUT', { ids: ['aaaaaaaaa1'], state: 'read' });
        const stored = await orm(env.DB).select().from(schema.itemState).all();

        expect(stored).toMatchObject([{ itemId: 'aaaaaaaaa1', state: 'read' }]);
    });

    it('ignores an id that is no item', async () => {
        const response = await write('PUT', { ids: ['nosuchitem', 'aaaaaaaaa2'], state: 'read' });
        const stored = await orm(env.DB).select().from(schema.itemState).all();

        expect(response.status).toBe(204);
        expect(stored).toMatchObject([{ itemId: 'aaaaaaaaa2' }]);
    });

    it.each([
        { name: 'no ids', body: { ids: [], state: 'read' } },
        { name: 'a state that is not one', body: { ids: ['aaaaaaaaa1'], state: 'saved' } },
        { name: 'no state', body: { ids: ['aaaaaaaaa1'] } },
    ])('refuses $name', async ({ body }) => {
        const response = await write('PUT', body);

        expect(response.status).toBe(400);
    });

    it('refuses anyone but the user', async () => {
        const response = await call('/api/item-state', {
            method: 'PUT',
            headers: { origin: ORIGIN, 'content-type': 'application/json' },
            body: JSON.stringify({ ids: ['aaaaaaaaa1'], state: 'read' }),
        });
        const { items } = await readingView();

        expect(response.status).toBe(401);
        expect(items).toHaveLength(3);
    });
});
