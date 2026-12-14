import { CLOSED, type Closed, FOUND, type Found, type ItemState, PAGE, type Page } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { ORIGIN, call, callAsReader } from '../helpers';

const ICON = 'data:image/png;base64,iVBORw0KGgo=';

/** Three sources, one per tab, and one version of the preferences for items to be scored against. */
async function sources(): Promise<void> {
    const database = orm(env.DB);
    await database.insert(schema.source).values([
        { id: 1, name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read' },
        { id: 2, name: 'Channel', feedUrl: 'https://channel.example/feed', kind: 'watch' },
        { id: 3, name: 'Show', feedUrl: 'https://show.example/feed', kind: 'listen' },
    ]);
    await database.insert(schema.preferencesVersion).values({ id: 1, note: 'test', snapshot: '{}' });
    await database.insert(schema.siteIcon).values([
        { host: 'paper.example', dataUrl: ICON },
        { host: 'show.example', dataUrl: null },
    ]);
}

async function item(
    id: string,
    sourceId: number,
    score: number,
    fields: {
        title?: string;
        summary?: string;
        category?: string;
        reason?: string;
        duplicateOf?: string;
        link?: string;
        seenAt?: string;
    } = {},
): Promise<void> {
    const host = ['paper', 'channel', 'show'][sourceId - 1] ?? 'paper';
    const database = orm(env.DB);
    await database.insert(schema.item).values({
        id,
        sourceId,
        title: fields.title ?? `Title of ${id}`,
        link: fields.link ?? `https://${host}.example/${id}`,
        summary: fields.summary ?? `Summary of ${id}`,
        publishedOn: '2026-12-07',
        ...(fields.seenAt === undefined ? {} : { createdAt: fields.seenAt, updatedAt: fields.seenAt }),
    });
    await database.insert(schema.score).values({
        itemId: id,
        score,
        category: fields.category ?? (score >= 50 ? 'keep' : 'Other'),
        topic: `Topic of ${id}`,
        reason: fields.reason ?? `Reason for ${id}`,
        duplicateOf: fields.duplicateOf ?? null,
        model: 'test-model',
        preferencesVersionId: 1,
    });
}

async function page(): Promise<Page> {
    const response = await callAsReader('/api/page');
    return valibot.parse(PAGE, await response.json());
}

async function write(method: string, body: unknown): Promise<Response> {
    return callAsReader('/api/item-state', {
        method,
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
}

describe('GET /api/page', () => {
    beforeEach(sources);

    it('refuses anyone but the reader', async () => {
        const response = await call('/api/page');

        expect(response.status).toBe(401);
    });

    it('answers every item good enough to show, best first, as the page shows it', async () => {
        await item('aaaaaaaaa1', 1, 90, { summary: 'A summary. The post A title appeared first on Paper.' });
        await item('aaaaaaaaa2', 2, 95);
        await item('aaaaaaaaa3', 3, 60);
        await item('aaaaaaaaa4', 1, 20);
        const { items } = await page();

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
            publishedOn: '2026-12-07',
            image: null,
            icon: '/api/icon/paper.example',
            also: [],
        });
    });

    it('lets an item fade off once it has waited long past its source cadence', async () => {
        const daysAgo = (days: number): string => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
        await item('aaaaaaaaa1', 1, 90, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa2', 1, 90, { seenAt: daysAgo(20) });
        const { items } = await page();

        expect(items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa2']);
    });

    it('leaves out a YouTube Short collected before Shorts were left out of feeds', async () => {
        await item('aaaaaaaaa1', 2, 90, { link: 'https://www.youtube.com/shorts/abc123' });
        await item('aaaaaaaaa2', 2, 20, { link: 'https://www.youtube.com/shorts/def456' });
        await item('aaaaaaaaa3', 2, 80, { link: 'https://www.youtube.com/watch?v=abc123' });
        const { items, leftOut } = await page();

        expect(items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa3']);
        expect(leftOut).toStrictEqual([]);
    });

    it('names no icon for a site that has none', async () => {
        await item('aaaaaaaaa1', 2, 90);
        await item('aaaaaaaaa2', 3, 80);
        const { items } = await page();

        expect(items.map((shown) => shown.icon)).toStrictEqual([null, null]);
    });

    it('leaves out of both lists an item too old to reach the page however it scored', async () => {
        const daysAgo = (days: number): string => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
        await item('aaaaaaaaa1', 1, 20, { seenAt: daysAgo(200) });
        await item('aaaaaaaaa2', 1, 20, { seenAt: daysAgo(100) });
        const { leftOut } = await page();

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
        const { items, leftOut } = await page();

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

    it('says why each item was left out, and links a duplicate to the item that covers its story, even once read', async () => {
        await item('aaaaaaaaa1', 1, 80);
        await item('aaaaaaaaa2', 1, 45, { category: 'Duplicate', reason: '', duplicateOf: 'aaaaaaaaa1' });
        await item('aaaaaaaaa3', 1, 40, { category: 'Other', reason: 'A short video clip.' });
        await item('aaaaaaaaa4', 1, 30, { category: 'Other', reason: 'Other' });
        await item('aaaaaaaaa5', 1, 20, { category: 'Duplicate', reason: '', duplicateOf: 'gone000000' });
        await write('PUT', { ids: ['aaaaaaaaa1'], state: 'read' });
        const { leftOut } = await page();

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
        const daysAgo = (days: number): string => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
        await item('aaaaaaaaa1', 1, 70, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa2', 1, 90, { seenAt: daysAgo(100) });
        await item('aaaaaaaaa3', 1, 90, { seenAt: daysAgo(5) });
        await item('aaaaaaaaa4', 1, 45, { category: 'Lower ranked' });
        await item('aaaaaaaaa5', 1, 30, { category: 'Opinion or column' });
        await item('aaaaaaaaa6', 1, 80, { seenAt: daysAgo(60) });
        await write('PUT', { ids: ['aaaaaaaaa6'], state: 'skipped' });
        const { items, leftOut } = await page();

        expect(items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa3']);
        expect(leftOut.map((group) => group.reason)).toStrictEqual(['Lower ranked', 'Aged out', 'Opinion or column']);
        expect(leftOut[1]?.items).toStrictEqual([
            expect.objectContaining({ id: 'aaaaaaaaa2', ids: ['aaaaaaaaa2'], why: '', duplicateOf: null }),
            expect.objectContaining({ id: 'aaaaaaaaa1', ids: ['aaaaaaaaa1'], why: '', duplicateOf: null }),
        ]);
    });

    it('lists a story that aged out once, and not while a version of it is on the page or closed', async () => {
        const daysAgo = (days: number): string => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
        await item('aaaaaaaaa1', 1, 70, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa2', 2, 90, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa3', 1, 80, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa4', 2, 80, { seenAt: daysAgo(5) });
        await item('aaaaaaaaa5', 1, 80, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa6', 2, 80, { seenAt: daysAgo(60) });
        const database = orm(env.DB);
        await database.insert(schema.story).values([1, 2, 3].map((id) => ({ id, label: `Story ${String(id)}` })));
        await database.insert(schema.storyItem).values([
            { itemId: 'aaaaaaaaa1', storyId: 1 },
            { itemId: 'aaaaaaaaa2', storyId: 1 },
            { itemId: 'aaaaaaaaa3', storyId: 2 },
            { itemId: 'aaaaaaaaa4', storyId: 2 },
            { itemId: 'aaaaaaaaa5', storyId: 3 },
            { itemId: 'aaaaaaaaa6', storyId: 3 },
        ]);
        await write('PUT', { ids: ['aaaaaaaaa6'], state: 'read' });
        const { leftOut } = await page();

        expect(
            leftOut.map(({ reason, items: left }) => [reason, left.map(({ id, ids }) => ({ id, ids }))]),
        ).toStrictEqual([['Aged out', [{ id: 'aaaaaaaaa2', ids: ['aaaaaaaaa1', 'aaaaaaaaa2'] }]]]);
    });

    it('keeps a closed story off the page when a version joins it later, even once the closed one has aged out', async () => {
        const daysAgo = (days: number): string => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
        await item('aaaaaaaaa1', 1, 90, { seenAt: daysAgo(60) });
        await item('aaaaaaaaa2', 2, 80);
        const database = orm(env.DB);
        await database.insert(schema.story).values({ id: 1, label: 'A story' });
        await database.insert(schema.storyItem).values([
            { itemId: 'aaaaaaaaa1', storyId: 1 },
            { itemId: 'aaaaaaaaa2', storyId: 1 },
        ]);
        await write('PUT', { ids: ['aaaaaaaaa1'], state: 'read' });
        const { items, leftOut } = await page();

        expect(items).toStrictEqual([]);
        expect(leftOut).toStrictEqual([]);
    });

    it('lists no left-out item the reader has closed, until it is restored', async () => {
        await item('aaaaaaaaa1', 1, 10);
        await item('aaaaaaaaa2', 1, 30);
        await write('PUT', { ids: ['aaaaaaaaa1'], state: 'read' });
        const after = await page();
        await write('DELETE', { ids: ['aaaaaaaaa1'] });
        const back = await page();

        expect(after.leftOut.flatMap((group) => group.items.map((left) => left.id))).toStrictEqual(['aaaaaaaaa2']);
        expect(back.leftOut.flatMap((group) => group.items.map((left) => left.id))).toStrictEqual([
            'aaaaaaaaa2',
            'aaaaaaaaa1',
        ]);
    });
});

describe('PUT and DELETE /api/item-state', () => {
    beforeEach(async () => {
        await sources();
        await item('aaaaaaaaa1', 1, 90);
        await item('aaaaaaaaa2', 1, 80);
        await item('aaaaaaaaa3', 2, 70);
    });

    it.each(['read', 'skipped'] as const)('takes an item marked %s off the page, on every device', async (state) => {
        const response = await write('PUT', { ids: ['aaaaaaaaa1'], state });
        const { items } = await page();
        const stored = await orm(env.DB).select().from(schema.itemState).all();

        expect(response.status).toBe(204);
        expect(items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa2', 'aaaaaaaaa3']);
        expect(stored).toMatchObject([{ itemId: 'aaaaaaaaa1', state }]);
    });

    it('takes every version of a story off the page when one is marked', async () => {
        await orm(env.DB).insert(schema.story).values({ id: 1, label: 'A story' });
        await orm(env.DB)
            .insert(schema.storyItem)
            .values([
                { itemId: 'aaaaaaaaa1', storyId: 1 },
                { itemId: 'aaaaaaaaa3', storyId: 1 },
            ]);
        const before = await page();
        const [leader] = before.items;
        await write('PUT', { ids: leader?.ids, state: 'read' });
        const after = await page();

        expect(before.items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa1', 'aaaaaaaaa2', 'aaaaaaaaa3']);
        expect(after.items.map((shown) => shown.id)).toStrictEqual(['aaaaaaaaa2']);
    });

    it('restores an item when the mark is undone', async () => {
        await write('PUT', { ids: ['aaaaaaaaa1', 'aaaaaaaaa2'], state: 'skipped' });
        const response = await write('DELETE', { ids: ['aaaaaaaaa1'] });
        const { items } = await page();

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

    it('refuses anyone but the reader', async () => {
        const response = await call('/api/item-state', {
            method: 'PUT',
            headers: { origin: ORIGIN, 'content-type': 'application/json' },
            body: JSON.stringify({ ids: ['aaaaaaaaa1'], state: 'read' }),
        });
        const { items } = await page();

        expect(response.status).toBe(401);
        expect(items).toHaveLength(3);
    });
});

/** Records that `id` was closed at `second` seconds past the minute. */
async function close(id: string, second: number, state: ItemState = 'read'): Promise<void> {
    const at = `2026-12-10T08:00:${String(second).padStart(2, '0')}.000Z`;
    await orm(env.DB).insert(schema.itemState).values({ itemId: id, state, createdAt: at, updatedAt: at });
}

async function closed(state: ItemState = 'read', before?: string): Promise<Closed> {
    const query = new URLSearchParams(before === undefined ? { state } : { state, before });
    const response = await callAsReader(`/api/closed?${query.toString()}`);
    return valibot.parse(CLOSED, await response.json());
}

describe('GET /api/closed', () => {
    beforeEach(sources);

    it('refuses anyone but the reader', async () => {
        const response = await call('/api/closed');

        expect(response.status).toBe(401);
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
        const { items, next } = await closed('skipped');

        expect(read.items.map(({ id, state }) => [id, state])).toStrictEqual([
            ['aaaaaaaaa4', 'read'],
            ['aaaaaaaaa1', 'read'],
        ]);
        expect(items).toStrictEqual([
            {
                id: 'aaaaaaaaa2',
                ids: ['aaaaaaaaa2'],
                link: 'https://channel.example/aaaaaaaaa2',
                title: 'Title of aaaaaaaaa2',
                source: 'Channel',
                publishedOn: '2026-12-07',
                state: 'skipped',
                closedAt: '2026-12-10T08:00:02.000Z',
            },
        ]);
        expect(next).toBeNull();
    });

    it('still answers an item too old to reach the page', async () => {
        await item('aaaaaaaaa1', 1, 90, { seenAt: '2020-01-01T00:00:00.000Z' });
        await close('aaaaaaaaa1', 1);
        const { items } = await closed();

        expect(items.map(({ id }) => id)).toStrictEqual(['aaaaaaaaa1']);
    });

    it('answers a story once, as its best scored version, with every version to restore', async () => {
        await item('aaaaaaaaa1', 1, 70);
        await item('aaaaaaaaa2', 2, 90);
        await item('aaaaaaaaa3', 1, 60);
        const database = orm(env.DB);
        await database.insert(schema.story).values({ id: 1, label: 'A story' });
        await database.insert(schema.storyItem).values([
            { itemId: 'aaaaaaaaa1', storyId: 1 },
            { itemId: 'aaaaaaaaa2', storyId: 1 },
        ]);
        await close('aaaaaaaaa1', 1);
        await close('aaaaaaaaa2', 1);
        await close('aaaaaaaaa3', 2);
        const { items } = await closed();

        expect(items.map(({ id, ids }) => ({ id, ids }))).toStrictEqual([
            { id: 'aaaaaaaaa3', ids: ['aaaaaaaaa3'] },
            { id: 'aaaaaaaaa2', ids: ['aaaaaaaaa1', 'aaaaaaaaa2'] },
        ]);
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
        const second = await closed('read', first.next ?? '');

        expect(first.items).toHaveLength(100);
        expect(first.items[0]?.id).toBe('aaaaaaa101');
        expect(second.items.map(({ id }) => id)).toStrictEqual(['aaaaaaa001', 'aaaaaaa000']);
        expect(second.next).toBeNull();
    });

    it('refuses a place in the list that is not one', async () => {
        const response = await callAsReader('/api/closed?state=read&before=yesterday');

        expect(response.status).toBe(400);
    });

    it.each(['', '?state=closed'])('refuses %j, which names neither list', async (query) => {
        const response = await callAsReader(`/api/closed${query}`);

        expect(response.status).toBe(400);
    });
});

async function find(query: string): Promise<Found> {
    const response = await callAsReader(`/api/search?${new URLSearchParams({ q: query }).toString()}`);
    return valibot.parse(FOUND, await response.json());
}

describe('GET /api/search', () => {
    beforeEach(sources);

    it('refuses anyone but the reader', async () => {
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

    it("answers in the page's sections: on the page by score, left out by reason, and what was closed latest first", async () => {
        await item('aaaaaaaaa1', 1, 60, { title: 'Canal open, lower' });
        await item('aaaaaaaaa2', 1, 95, { title: 'Canal skipped' });
        await item('aaaaaaaaa3', 1, 55, { title: 'Canal read' });
        await item('aaaaaaaaa4', 1, 70, { title: 'Canal open, higher' });
        await item('aaaaaaaaa5', 1, 30, {
            title: 'Canal left out',
            category: 'Opinion or column',
            reason: 'A column.',
        });
        await item('aaaaaaaaa6', 1, 99, { title: 'Canal aged out', seenAt: '2020-01-01T00:00:00.000Z' });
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

    it("names every version of a found item's story", async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Harbour' });
        await item('aaaaaaaaa2', 2, 90);
        const database = orm(env.DB);
        await database.insert(schema.story).values({ id: 1, label: 'A story' });
        await database.insert(schema.storyItem).values([
            { itemId: 'aaaaaaaaa1', storyId: 1 },
            { itemId: 'aaaaaaaaa2', storyId: 1 },
        ]);
        const { items } = await find('harbour');

        expect(items.map(({ id, ids }) => ({ id, ids }))).toStrictEqual([
            { id: 'aaaaaaaaa1', ids: ['aaaaaaaaa1', 'aaaaaaaaa2'] },
        ]);
    });

    it('answers a closed story once, as its best scored version that matched', async () => {
        await item('aaaaaaaaa1', 1, 70, { title: 'Lighthouse, briefly' });
        await item('aaaaaaaaa2', 2, 90, { title: 'Lighthouse, at length' });
        const database = orm(env.DB);
        await database.insert(schema.story).values({ id: 1, label: 'A story' });
        await database.insert(schema.storyItem).values([
            { itemId: 'aaaaaaaaa1', storyId: 1 },
            { itemId: 'aaaaaaaaa2', storyId: 1 },
        ]);
        await close('aaaaaaaaa1', 1);
        await close('aaaaaaaaa2', 1);
        const { read } = await find('lighthouse');

        expect(read.map(({ id, ids }) => ({ id, ids }))).toStrictEqual([
            { id: 'aaaaaaaaa2', ids: ['aaaaaaaaa1', 'aaaaaaaaa2'] },
        ]);
    });

    it('answers an open version of a story the reader closed with that story, not as on the page', async () => {
        await item('aaaaaaaaa1', 1, 90, { title: 'Viaduct, the first telling' });
        await item('aaaaaaaaa2', 2, 80, { title: 'Viaduct, told again later' });
        const database = orm(env.DB);
        await database.insert(schema.story).values({ id: 1, label: 'A story' });
        await database.insert(schema.storyItem).values([
            { itemId: 'aaaaaaaaa1', storyId: 1 },
            { itemId: 'aaaaaaaaa2', storyId: 1 },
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
        const response = await callAsReader(`/api/search?${new URLSearchParams({ q: query }).toString()}`);

        expect(response.status).toBe(400);
    });
});

describe('GET /api/icon/:host', () => {
    beforeEach(sources);

    it("serves a site's icon as an image the browser may keep", async () => {
        const response = await callAsReader('/api/icon/paper.example');

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('image/png');
        expect(response.headers.get('cache-control')).toBe('private, max-age=604800');
        await expect(response.bytes()).resolves.toStrictEqual(Uint8Array.fromBase64('iVBORw0KGgo='));
    });

    it.each(['show.example', 'unknown.example'])('answers 404 for %s, which has none', async (host) => {
        const response = await callAsReader(`/api/icon/${host}`);

        expect(response.status).toBe(404);
    });
});
