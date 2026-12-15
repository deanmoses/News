import { CLOSED, type Closed, FOUND, type Found, type ItemState } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { callAsReader } from '../helpers';
import { item, readingView, sources, write } from '../reading-view';

// What one reader does is theirs alone: ada and grace use the site at once, and neither sees or changes the other's.

const FIRST = 'aaaaaaaaa1';
const SECOND = 'aaaaaaaaa2';
const THIRD = 'aaaaaaaaa3';

beforeEach(async () => {
    await sources();
    await item(FIRST, 1, 90);
    await item(SECOND, 1, 80);
    await item(THIRD, 2, 70);
});

async function shown(username: string): Promise<string[]> {
    const { items } = await readingView(username);
    return items.map(({ id }) => id);
}

async function closed(username: string, state: ItemState): Promise<Closed['items']> {
    const response = await callAsReader(`/api/closed?state=${state}`, {}, username);
    return valibot.parse(CLOSED, await response.json()).items;
}

async function found(username: string): Promise<Found> {
    const response = await callAsReader('/api/search?q=title', {}, username);
    return valibot.parse(FOUND, await response.json());
}

describe('what one reader closes', () => {
    it('stays open for the other, in the tabs, the closed lists and the search', async () => {
        const before = { view: await readingView('grace'), found: await found('grace') };

        await write('PUT', { ids: [FIRST], state: 'read' }, 'ada');

        await expect(shown('ada')).resolves.toStrictEqual([SECOND, THIRD]);
        await expect(closed('ada', 'read')).resolves.toMatchObject([{ id: FIRST }]);
        expect((await found('ada')).read).toMatchObject([{ id: FIRST }]);

        await expect(readingView('grace')).resolves.toStrictEqual(before.view);
        await expect(closed('grace', 'read')).resolves.toStrictEqual([]);
        await expect(found('grace')).resolves.toStrictEqual(before.found);
    });

    it('is closed each in their own way, and listed once', async () => {
        await write('PUT', { ids: [FIRST], state: 'read' }, 'ada');
        await write('PUT', { ids: [FIRST], state: 'skipped' }, 'grace');

        await expect(closed('ada', 'read')).resolves.toMatchObject([{ id: FIRST, state: 'read' }]);
        await expect(closed('ada', 'skipped')).resolves.toStrictEqual([]);
        await expect(closed('grace', 'read')).resolves.toStrictEqual([]);
        await expect(closed('grace', 'skipped')).resolves.toMatchObject([{ id: FIRST, state: 'skipped' }]);
        const both = await found('ada');
        expect([...both.read, ...both.skipped]).toHaveLength(1);
    });

    it('is restored for them alone', async () => {
        await write('PUT', { ids: [FIRST], state: 'read' }, 'ada');
        await write('PUT', { ids: [FIRST], state: 'read' }, 'grace');

        await write('DELETE', { ids: [FIRST] }, 'grace');

        await expect(shown('ada')).resolves.toStrictEqual([SECOND, THIRD]);
        await expect(shown('grace')).resolves.toStrictEqual([FIRST, SECOND, THIRD]);
    });

    it('closes a story for them alone, whichever version the other closed last', async () => {
        const database = orm(env.DB);
        await database.insert(schema.story).values({ id: 1, label: 'A story' });
        await database.insert(schema.storyItem).values([
            { itemId: FIRST, storyId: 1 },
            { itemId: THIRD, storyId: 1 },
        ]);
        await write('PUT', { ids: [FIRST], state: 'read' }, 'ada');
        await expect(shown('grace')).resolves.toStrictEqual([FIRST, SECOND, THIRD]);

        await write('PUT', { ids: [THIRD], state: 'skipped' }, 'grace');

        await expect(closed('ada', 'read')).resolves.toMatchObject([{ id: FIRST, ids: [FIRST] }]);
        await expect(closed('grace', 'skipped')).resolves.toMatchObject([{ id: THIRD, ids: [THIRD] }]);
    });

    it("is left out of a rescore of their reading view and not of the other's", async () => {
        await write('PUT', { ids: [FIRST], state: 'read' }, 'ada');
        const count = async (username: string): Promise<unknown> =>
            (await callAsReader('/api/runs/rescore?scope=readingView', {}, username)).json();

        await expect(count('ada')).resolves.toStrictEqual({ items: 2 });
        await expect(count('grace')).resolves.toStrictEqual({ items: 3 });
    });
});
