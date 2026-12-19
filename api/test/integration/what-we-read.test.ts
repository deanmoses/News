import { type Moment, WHAT_WE_READ, type WhatWeRead } from '@news/shared';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { addUser, call, callAsUser } from '../helpers';
import { item, sources, write } from '../reading-view';

// The page of what everyone here has read: ada, grace and hedy, none of whom follows another.

const FIRST = 'aaaaaaaaa1';
const SECOND = 'aaaaaaaaa2';
const VIDEO = 'aaaaaaaaa3';
const EPISODE = 'aaaaaaaaa4';

beforeEach(async () => {
    await sources(['grace']);
    await addUser('hedy');
    await item(FIRST, 1, 90, { users: ['grace'] });
    await item(SECOND, 1, 20, { users: ['grace'] });
    await item(VIDEO, 2, 70, { users: ['grace'] });
    await item(EPISODE, 3, 70, { users: ['grace'], appleLink: null });
});

async function page(username: string, from?: number): Promise<WhatWeRead> {
    const path = `/api/what-we-read${from === undefined ? '' : `?from=${String(from)}`}`;
    return valibot.parse(WHAT_WE_READ, await (await callAsUser(path, {}, username)).json());
}

const ids = ({ items }: WhatWeRead): string[] => items.map(({ id }) => id);

/** Records that `username` read `id` at `minute` minutes past the hour. */
async function read(username: string, id: string, minute: number): Promise<void> {
    const at = `2026-12-10T08:${String(minute).padStart(2, '0')}:00.000Z` as Moment;
    await orm(env.DB)
        .insert(schema.itemState)
        .values({ username, itemId: id, state: 'read', createdAt: at, updatedAt: at });
}

async function cluster(...itemIds: string[]): Promise<void> {
    const database = orm(env.DB);
    await database.insert(schema.cluster).values({ id: 1, label: 'A story' });
    await database.insert(schema.clusterItem).values(itemIds.map((itemId) => ({ itemId, clusterId: 1 })));
}

describe('what we are reading', () => {
    it('is what anyone has read and by whom, the latest marked by anyone first, with nothing scored', async () => {
        await read('grace', FIRST, 1);
        await read('ada', SECOND, 2);
        await read('hedy', FIRST, 3);
        await read('grace', VIDEO, 2);

        const { items, next } = await page('ada');

        expect(items.map(({ id, readBy, youRead }) => ({ id, readBy, youRead }))).toStrictEqual([
            { id: FIRST, readBy: ['grace', 'hedy'], youRead: false },
            { id: SECOND, readBy: [], youRead: true },
            { id: VIDEO, readBy: ['grace'], youRead: false },
        ]);
        expect(next).toBeNull();
        expect((await page('grace')).items[0]).toMatchObject({ readBy: ['hedy'], youRead: true });
    });

    it('lists a cluster once, whichever version each of them read, and marks all of it', async () => {
        await cluster(FIRST, SECOND, VIDEO);
        await read('grace', SECOND, 1);
        await read('hedy', FIRST, 2);

        await expect(page('ada')).resolves.toMatchObject({
            items: [
                {
                    id: FIRST,
                    ids: [FIRST, SECOND, VIDEO],
                    also: [{ id: SECOND, source: 'Paper', link: `https://paper.example/${SECOND}` }],
                    readBy: ['grace', 'hedy'],
                },
            ],
        });
    });

    it('holds what the user says they read here, until they take it back', async () => {
        await read('grace', FIRST, 1);
        await write('PUT', { ids: [FIRST], state: 'read' }, 'ada');

        expect((await page('hedy')).items[0]?.readBy).toStrictEqual(['ada', 'grace']);

        await write('DELETE', { ids: [FIRST] }, 'ada');

        expect((await page('hedy')).items[0]?.readBy).toStrictEqual(['grace']);
    });

    it('says nothing of what anyone would not read, even to them', async () => {
        await read('grace', FIRST, 1);
        const before = await page('ada');

        await write('PUT', { ids: [FIRST, SECOND], state: 'skipped' }, 'hedy');
        await write('PUT', { ids: [FIRST, VIDEO], state: 'skipped' }, 'ada');

        // But that she has done so once herself, which only she is told.
        const timesDone = { read: 0, skipped: 1, restore: 0, retract: 0 };
        await expect(page('ada')).resolves.toStrictEqual({ ...before, timesDone });

        // What was read and then would not be is as if it had been restored.
        await write('PUT', { ids: [FIRST], state: 'skipped' }, 'grace');

        await expect(page('ada')).resolves.toStrictEqual({ items: [], next: null, timesDone });
    });

    it('leaves out an episode that cannot be opened and one who was removed', async () => {
        await read('grace', EPISODE, 1);
        await read('grace', FIRST, 2);
        await read('hedy', FIRST, 2);
        await read('hedy', SECOND, 3);
        await orm(env.DB).update(schema.user).set({ removedAt: schema.NOW }).where(eq(schema.user.username, 'hedy'));

        const shown = await page('ada');

        expect(ids(shown)).toStrictEqual([FIRST]);
        expect(shown.items[0]?.readBy).toStrictEqual(['grace']);
    });

    it('comes in parts', async () => {
        for (let count = 0; count < 52; count += 1) {
            const id = `bbbbbbbb${String(count).padStart(2, '0')}`;
            await item(id, 1, 90, { users: ['grace'] });
            await read('grace', id, count);
        }

        const first = await page('ada');
        const second = await page('ada', first.next ?? 0);

        expect(first.items).toHaveLength(50);
        expect(ids(second)).toStrictEqual(['bbbbbbbb01', 'bbbbbbbb00']);
        expect(second.next).toBeNull();
        expect((await callAsUser('/api/what-we-read?from=soon', {}, 'ada')).status).toBe(400);
    });

    it('is told to nobody who is not logged in', async () => {
        expect((await call('/api/what-we-read')).status).toBe(401);
    });
});
