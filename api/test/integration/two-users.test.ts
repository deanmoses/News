import {
    CLOSED,
    type Closed,
    FOUND,
    type Found,
    type ItemState,
    SETTINGS,
    SETTINGS_CHANGES,
    type Settings,
    SOURCE_KIND,
    TAUGHT_AFTER,
} from '@news/shared';
import { env } from 'cloudflare:workers';
import { and, eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { removal } from '../../src/auth/removal';
import { collect } from '../../src/pipeline/run';
import { ORIGIN, addFollows, callAsUser } from '../helpers';
import { item, readingView, sources, write } from '../reading-view';

// What one user does is theirs alone: ada and grace use the site at once, and neither sees or changes the other's.

const FIRST = 'aaaaaaaaa1';
const SECOND = 'aaaaaaaaa2';
const THIRD = 'aaaaaaaaa3';

beforeEach(async () => {
    await sources([]);
    const users = ['ada', 'grace'];
    await item(FIRST, 1, 90, { users });
    await item(SECOND, 1, 80, { users });
    await item(THIRD, 2, 70, { users });
});

async function shown(username: string): Promise<string[]> {
    const { items } = await readingView(username);
    return items.map(({ id }) => id);
}

async function closed(username: string, state: ItemState): Promise<Closed['items']> {
    const lists = await Promise.all(
        SOURCE_KIND.options.map(async (tab) => {
            const response = await callAsUser(`/api/closed?state=${state}&tab=${tab}`, {}, username);
            return valibot.parse(CLOSED, await response.json()).items;
        }),
    );
    return lists.flat();
}

async function found(username: string): Promise<Found> {
    const response = await callAsUser('/api/search?q=title', {}, username);
    return valibot.parse(FOUND, await response.json());
}

describe('what one user closes', () => {
    beforeEach(async () => {
        for (const username of ['ada', 'grace']) {
            await addFollows(username, { sourceId: 1 }, { sourceId: 2 }, { sourceId: 3 });
        }
    });

    it('stays open for the other, in the tabs, the closed lists and the search', async () => {
        const before = { view: await readingView('grace'), found: await found('grace') };

        await write('PUT', { ids: [FIRST], state: 'read' }, 'ada');

        await expect(shown('ada')).resolves.toStrictEqual([SECOND, THIRD]);
        await expect(closed('ada', 'read')).resolves.toMatchObject([{ id: FIRST }]);
        expect((await found('ada')).read).toMatchObject([{ id: FIRST }]);
        expect((await readingView('ada')).hasClosed).toStrictEqual({ read: ['read'], skipped: [] });
        expect((await readingView('ada')).timesDone).toStrictEqual({ read: 1, skipped: 0, restore: 0, retract: 0 });

        await expect(readingView('grace')).resolves.toStrictEqual(before.view);
        expect(before.view.hasClosed).toStrictEqual({ read: [], skipped: [] });
        expect(before.view.timesDone).toStrictEqual({ read: 0, skipped: 0, restore: 0, retract: 0 });
        await expect(closed('grace', 'read')).resolves.toStrictEqual([]);
        await expect(found('grace')).resolves.toStrictEqual(before.found);
    });

    it('is counted for them alone, each way and each restore, no further than they are taught', async () => {
        // Once more than is counted.
        for (let time = 0; time <= TAUGHT_AFTER; time += 1) {
            await write('PUT', { ids: [FIRST], state: 'skipped' }, 'ada');
        }
        await write('PUT', { ids: [FIRST], state: 'read' }, 'ada');
        await write('DELETE', { ids: [FIRST] }, 'ada');
        await write('DELETE', { ids: [SECOND] }, 'grace');
        await write('DELETE', { ids: [THIRD], as: 'retract' }, 'grace');

        expect((await readingView('ada')).timesDone).toStrictEqual({
            read: 1,
            skipped: TAUGHT_AFTER,
            restore: 1,
            retract: 0,
        });
        expect((await readingView('grace')).timesDone).toStrictEqual({ read: 0, skipped: 0, restore: 1, retract: 1 });
    });

    it('is not counted when it only takes back what they did', async () => {
        await write('PUT', { ids: [FIRST], state: 'read' }, 'ada');
        await write('DELETE', { ids: [FIRST], as: 'undo' }, 'ada');
        await write('PUT', { ids: [FIRST], state: 'read', isUndo: true }, 'ada');

        await expect(closed('ada', 'read')).resolves.toMatchObject([{ id: FIRST }]);
        expect((await readingView('ada')).timesDone).toStrictEqual({ read: 1, skipped: 0, restore: 0, retract: 0 });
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

    it('closes a cluster for them alone, whichever version the other closed last', async () => {
        const database = orm(env.DB);
        await database.insert(schema.cluster).values({ id: 1, label: 'A story' });
        await database.insert(schema.clusterItem).values([
            { itemId: FIRST, clusterId: 1 },
            { itemId: THIRD, clusterId: 1 },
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
            (await callAsUser('/api/runs/rescore?scope=readingView', {}, username)).json();

        await expect(count('ada')).resolves.toStrictEqual({ items: 2, cents: 1 });
        await expect(count('grace')).resolves.toStrictEqual({ items: 3, cents: 1 });
    });
});

async function change(method: string, path: string, body: unknown, username: string): Promise<Response> {
    return callAsUser(
        `/api/settings/${path}`,
        { method, headers: { origin: ORIGIN }, body: JSON.stringify(body) },
        username,
    );
}

async function settingsOf(username: string): Promise<Settings> {
    const response = await callAsUser('/api/settings', {}, username);
    return valibot.parse(SETTINGS, await response.json());
}

async function changesOf(username: string): Promise<string[]> {
    const response = await callAsUser('/api/settings/changes', {}, username);
    return valibot.parse(SETTINGS_CHANGES, await response.json()).changes.map(({ operation }) => operation);
}

describe('what one user follows', () => {
    const FEED = 'https://paper.example/feed';

    it('is nothing to the other: following, the reason for stopping, the priority and the record of it', async () => {
        await addFollows('ada', { sourceId: 1 });
        await addFollows('grace', { sourceId: 1 });

        await change('PUT', 'sources/1/priority', { priority: 'favorite' }, 'ada');
        await change('PUT', 'sources/1/inactive', { reason: 'Dull.' }, 'grace');

        const [adas, graces] = [await settingsOf('ada'), await settingsOf('grace')];
        expect(adas.sources[0]).toMatchObject({ active: true, inactiveReason: null, priority: 'favorite' });
        expect(graces.sources[0]).toMatchObject({ active: false, inactiveReason: 'Dull.', priority: 'normal' });
        await expect(changesOf('ada')).resolves.toStrictEqual(['source.set_priority']);
        await expect(changesOf('grace')).resolves.toStrictEqual(['source.turn_off']);
    });

    it('can be a feed the other added, which keeps the details it has', async () => {
        await addFollows('ada', { sourceId: 1, priority: 'favorite' });
        const body = { name: 'My paper', feedUrl: FEED, kind: 'watch', cadence: 'daily' };

        const added = await change('POST', 'sources', body, 'grace');
        const again = await change('POST', 'sources', body, 'grace');

        expect([added.status, again.status]).toStrictEqual([201, 409]);
        const { sources: graces } = await settingsOf('grace');
        expect(graces[0]).toMatchObject({ id: 1, name: 'Paper', kind: 'read', active: true, priority: 'normal' });
    });

    it('shares the name, which either can change', async () => {
        await addFollows('ada', { sourceId: 1, priority: 'favorite' });

        await change('PUT', 'sources/1/name', { name: 'The Paper' }, 'grace');

        const { sources: adas } = await settingsOf('ada');
        expect(adas[0]).toMatchObject({ name: 'The Paper', priority: 'favorite' });
    });

    it('is collected while anyone who may log in follows it', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 503 }));
        await addFollows('ada', { sourceId: 1, active: false }, { sourceId: 2 }, { sourceId: 3 });
        await addFollows('grace', { sourceId: 1 }, { sourceId: 2, active: false });
        await addFollows('joan', { sourceId: 3 });
        await env.DB.batch(removal('ada').map((statement) => env.DB.prepare(statement)));

        const { failedFeeds } = await collect(env, null, new Date());

        expect(failedFeeds.map(({ source }) => source)).toStrictEqual(['Paper', 'Show']);
    });
});

describe('what is scored for one user', () => {
    const FOURTH = 'aaaaaaaaa4';
    const FIFTH = 'aaaaaaaaa5';

    beforeEach(async () => {
        for (const username of ['ada', 'grace']) {
            await addFollows(username, { sourceId: 1 }, { sourceId: 2 });
        }
        await item(FOURTH, 1, 60, { title: 'Only of ada', users: ['ada'] });
        await item(FIFTH, 1, 60, { title: 'Scored for both', users: ['ada', 'grace'] });
        await orm(env.DB)
            .update(schema.score)
            .set({ score: 10, category: 'Columns', reason: 'Dull to grace.' })
            .where(and(eq(schema.score.itemId, FIFTH), eq(schema.score.username, 'grace')));
    });

    it('is what their reading view goes by, and what was not is in no list of theirs', async () => {
        await expect(shown('ada')).resolves.toStrictEqual(expect.arrayContaining([FOURTH, FIFTH]));
        const graces = await readingView('grace');

        expect(graces.items.map(({ id }) => id).toSorted()).toStrictEqual([FIRST, SECOND, THIRD]);
        expect(graces.leftOut).toMatchObject([{ reason: 'Columns', items: [{ id: FIFTH, why: 'Dull to grace.' }] }]);
        expect(JSON.stringify(graces)).not.toContain('Only of ada');
    });

    it('is what their search finds', async () => {
        const look = async (username: string, words: string): Promise<string> =>
            (await callAsUser(`/api/search?q=${encodeURIComponent(words)}`, {}, username)).text();

        await expect(look('ada', 'only of ada')).resolves.toContain(FOURTH);
        await expect(look('grace', 'only of ada')).resolves.not.toContain(FOURTH);
        await expect(look('ada', 'scored for both')).resolves.not.toContain('Dull to grace.');
        await expect(look('grace', 'scored for both')).resolves.toContain('Dull to grace.');
    });

    it('stays theirs when they stop following everything, until it is gone', async () => {
        const before = await shown('grace');

        await orm(env.DB).update(schema.follow).set({ active: false }).where(eq(schema.follow.username, 'grace'));

        await expect(readingView('grace')).resolves.toMatchObject({ setup: null });
        await expect(shown('grace')).resolves.toStrictEqual(before);
    });
});

describe('setting up', () => {
    it('is for each user: one with no source is shown nothing, and one who has said nothing of themselves all', async () => {
        await addFollows('ada', { sourceId: 1 });

        await expect(readingView('joan')).resolves.toMatchObject({ setup: 'sources', items: [], leftOut: [] });
        const adas = await readingView('ada');
        expect(adas.setup).toBe('preferences');
        expect(adas.items).toHaveLength(3);
    });

    it.for([
        { path: 'about', method: 'PUT', body: { about: 'Reads slowly.' } },
        { path: 'likes', method: 'POST', body: { name: 'Canals', description: 'Any.' } },
        { path: 'dislikes', method: 'POST', body: { name: 'Canals', description: 'Any.' } },
    ])('is done once a user with a source has said anything: $path', async ({ path, method, body }) => {
        await addFollows('ada', { sourceId: 1 });

        await change(method, path, body, 'ada');

        await expect(readingView('ada')).resolves.toMatchObject({ setup: null });
    });
});

describe('what one user prefers', () => {
    const CANALS = { name: 'Canals', description: 'Any canal.' };

    it('is nothing to the other: the lists, the text about them and the record of it', async () => {
        await change('POST', 'dislikes', CANALS, 'ada');
        await change('PUT', 'about', { about: 'Reads slowly.' }, 'ada');
        const before = await settingsOf('ada');

        const named = await change('POST', 'dislikes', { ...CANALS, description: 'Mine.' }, 'grace');

        expect(named.status).toBe(201);
        await expect(settingsOf('ada')).resolves.toStrictEqual(before);
        const graces = await settingsOf('grace');
        expect(graces).toMatchObject({ about: null, dislikes: [{ id: 2, description: 'Mine.' }] });
        await expect(changesOf('ada')).resolves.toStrictEqual(['about.set', 'dislike.add']);
        await expect(changesOf('grace')).resolves.toStrictEqual(['dislike.add']);
    });

    it.for([
        { list: 'likes', row: CANALS, edit: { description: 'None.' } },
        { list: 'dislikes', row: CANALS, edit: { description: 'None.' } },
    ])(
        'cannot be edited, removed, reordered or proposed in a trial by the other: $list',
        async ({ list, row, edit }) => {
            await change('POST', list, row, 'ada');
            const before = await settingsOf('ada');
            const proposal = { note: 'Not mine', [list]: [{ ...row, id: 1 }] };

            const answers = [
                await change('PATCH', `${list}/1`, edit, 'grace'),
                await change('DELETE', `${list}/1`, {}, 'grace'),
                await change('PUT', `${list}/order`, { ids: [1] }, 'grace'),
                await callAsUser(
                    '/api/trial',
                    { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify(proposal) },
                    'grace',
                ),
            ];

            expect(answers.map(({ status }) => status)).toStrictEqual([404, 404, 409, 400]);
            await expect(settingsOf('ada')).resolves.toStrictEqual(before);
        },
    );
});
