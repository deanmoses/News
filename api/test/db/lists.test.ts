import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { isAmong, orm, schema } from '../../src/db';
import { readClosed } from '../../src/reading-view/closed';
import { mark } from '../../src/reading-view/read';
import { item, sources } from '../reading-view';

// D1 takes a hundred values in a statement, so each of these has more to name than would fit as a value each.

/** `count` items that made the cut, by id. */
async function items(count: number): Promise<string[]> {
    const ids = Array.from({ length: count }, (_unused, index) => index.toString(16).padStart(10, '0'));
    for (const id of ids) {
        await item(id, 1, 90);
    }
    return ids;
}

beforeEach(async () => {
    await sources();
});

describe('a list of any length', () => {
    it('finds what it names, and nothing when it is empty', async () => {
        const ids = await items(3);
        const named = Array.from({ length: 500 }, (_unused, index) => `unknown ${String(index)}`);
        const { item: table } = schema;

        await expect(orm(env.DB).$count(table, isAmong(table.id, [...named, ...ids]))).resolves.toBe(3);
        await expect(orm(env.DB).$count(table, isAmong(table.id, []))).resolves.toBe(0);
    });

    it('is closed at once, again and all', async () => {
        const ids = await items(50);
        const database = orm(env.DB);

        await mark(database, 'ada', ids, 'read');
        await mark(database, 'ada', [...ids, 'unknown'], 'skipped');

        const closed = await database.select().from(schema.itemState).all();
        expect(closed.map(({ itemId }) => itemId).toSorted()).toStrictEqual(ids);
        expect(new Set(closed.map(({ username, state }) => `${username} ${state}`))).toStrictEqual(
            new Set(['ada skipped']),
        );
    });

    it('is listed as closed when each is a cluster', async () => {
        const ids = await items(100);
        const database = orm(env.DB);
        for (const itemId of ids) {
            const { id: clusterId } = await database
                .insert(schema.cluster)
                .values({ label: 'Boats' })
                .returning({ id: schema.cluster.id })
                .get();
            await database.insert(schema.clusterItem).values({ clusterId, itemId });
        }
        await mark(database, 'ada', ids, 'read');

        const { items: closed } = await readClosed(database, 'ada', 'read', 'read', null);

        expect(closed).toHaveLength(100);
    });
});
