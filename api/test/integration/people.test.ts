import { CLOSED, type Closed, FOUND, type Found, type ItemState, PEOPLE, type Person, SOURCE_KIND } from '@news/shared';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { ORIGIN, addUser, call, callAsUser } from '../helpers';
import { connect, publishApp, useTool } from '../mcp';
import { item, readingView, sources, write } from '../reading-view';

// Following another user: ada and grace, and hedy, whom neither follows unless a test says so. What a user has read is
// told to whoever follows them, and nothing else of theirs is told to anyone.

const USERS = ['ada', 'grace', 'hedy'];
const HIGH = 'aaaaaaaaa1';
const LOW = 'aaaaaaaaa2';
const VIDEO = 'aaaaaaaaa3';

beforeEach(async () => {
    await sources(USERS);
    await item(HIGH, 1, 90, { users: USERS });
    await item(LOW, 1, 20, { users: USERS });
    await item(VIDEO, 2, 70, { users: USERS });
});

async function follow(username: string, name: string, method: 'PUT' | 'DELETE' = 'PUT'): Promise<Response> {
    return callAsUser(`/api/people/${name}/following`, { method, headers: { origin: ORIGIN } }, username);
}

async function people(username: string): Promise<Person[]> {
    return valibot.parse(PEOPLE, await (await callAsUser('/api/people', {}, username)).json()).people;
}

async function closed(username: string, state: ItemState): Promise<Pick<Closed, 'items'>> {
    const lists = await Promise.all(
        SOURCE_KIND.options.map(async (tab) => {
            const response = await callAsUser(`/api/closed?state=${state}&tab=${tab}`, {}, username);
            return valibot.parse(CLOSED, await response.json()).items;
        }),
    );
    return { items: lists.flat() };
}

async function found(username: string): Promise<Found> {
    return valibot.parse(FOUND, await (await callAsUser('/api/search?q=title', {}, username)).json());
}

async function mark(username: string, state: ItemState, ...ids: string[]): Promise<void> {
    await write('PUT', { ids, state }, username);
}

/** Who has read each item of the reading view, by the item's id, wherever in it the item is. */
async function labels(username: string): Promise<Record<string, string[]>> {
    const { items, leftOut } = await readingView(username);
    const all = [...items, ...leftOut.flatMap((group) => group.items)];
    return Object.fromEntries(all.map(({ id, readBy }) => [id, readBy]));
}

/** Puts the items into one cluster. */
async function cluster(...ids: string[]): Promise<void> {
    const database = orm(env.DB);
    await database.insert(schema.cluster).values({ id: 1, label: 'A story' });
    await database.insert(schema.clusterItem).values(ids.map((itemId) => ({ itemId, clusterId: 1 })));
}

/** All that the site and a connected app answer `username` of people and items. */
async function everything(username: string, token: string): Promise<unknown> {
    return {
        people: await people(username),
        view: await readingView(username),
        found: await found(username),
        read: await closed(username, 'read'),
        skipped: await closed(username, 'skipped'),
        whatWeRead: await (await callAsUser('/api/what-we-read', {}, username)).json(),
        tools: [await useTool(token, 'list_people'), await useTool(token, 'find_stories', { words: 'title' })],
    };
}

describe('the people', () => {
    it('are everyone else, with whom the user follows and who follows them', async () => {
        await follow('ada', 'grace');
        await follow('hedy', 'ada');

        await expect(people('ada')).resolves.toStrictEqual([
            { username: 'grace', following: true, followsYou: false },
            { username: 'hedy', following: false, followsYou: true },
        ]);
    });

    it('do not include one who was removed, who can be followed no more', async () => {
        await follow('ada', 'grace');
        await mark('grace', 'read', HIGH);
        await orm(env.DB).update(schema.user).set({ removedAt: schema.NOW }).where(eq(schema.user.username, 'grace'));

        expect((await people('ada')).map(({ username }) => username)).toStrictEqual(['hedy']);
        expect((await follow('ada', 'grace')).status).toBe(404);
        await expect(labels('ada')).resolves.toMatchObject({ [HIGH]: [] });
    });

    it('are told to nobody who is not logged in', async () => {
        expect((await call('/api/people')).status).toBe(401);
        expect((await call('/api/people/grace/following', { method: 'PUT' })).status).toBe(401);
    });

    it('are followed and no longer followed as often as asked', async () => {
        expect((await follow('ada', 'Grace')).status).toBe(200);
        expect((await follow('ada', 'grace')).status).toBe(200);
        await expect(people('ada')).resolves.toMatchObject([{ following: true }, { following: false }]);

        expect((await follow('ada', 'grace', 'DELETE')).status).toBe(200);
        expect((await follow('ada', 'grace', 'DELETE')).status).toBe(200);
        await expect(people('ada')).resolves.toMatchObject([{ following: false }, { following: false }]);
    });

    it.each([
        { name: 'ada', status: 400 },
        { name: 'nobody', status: 404 },
    ])('cannot be followed as $name by ada', async ({ name, status }) => {
        expect((await follow('ada', name)).status).toBe(status);
    });
});

describe('what a followed user has read', () => {
    beforeEach(async () => {
        await follow('ada', 'grace');
    });

    it('is labeled wherever the follower sees it', async () => {
        await mark('grace', 'read', HIGH, LOW, VIDEO);

        await expect(labels('ada')).resolves.toStrictEqual({ [HIGH]: ['grace'], [LOW]: ['grace'], [VIDEO]: ['grace'] });

        await mark('ada', 'read', HIGH);
        await mark('ada', 'skipped', VIDEO);

        await expect(closed('ada', 'read')).resolves.toMatchObject({ items: [{ id: HIGH, readBy: ['grace'] }] });
        await expect(closed('ada', 'skipped')).resolves.toMatchObject({ items: [{ id: VIDEO, readBy: ['grace'] }] });
        await expect(found('ada')).resolves.toMatchObject({
            items: [],
            leftOut: [{ items: [{ id: LOW, readBy: ['grace'] }] }],
            read: [{ id: HIGH, readBy: ['grace'] }],
            skipped: [{ id: VIDEO, readBy: ['grace'] }],
        });
    });

    it('is told one way, and of nobody the user does not follow', async () => {
        await mark('ada', 'read', VIDEO);
        await mark('grace', 'read', HIGH);
        await mark('hedy', 'read', HIGH, LOW);

        await expect(labels('ada')).resolves.toStrictEqual({ [HIGH]: ['grace'], [LOW]: [] });
        await expect(labels('grace')).resolves.toStrictEqual({ [LOW]: [], [VIDEO]: [] });
        await expect(labels('hedy')).resolves.toStrictEqual({ [VIDEO]: [] });
    });

    it('names everyone followed who has read it', async () => {
        await follow('ada', 'hedy');
        await mark('hedy', 'read', HIGH);
        await mark('grace', 'read', HIGH);

        await expect(labels('ada')).resolves.toMatchObject({ [HIGH]: ['grace', 'hedy'], [LOW]: [] });
    });

    it('counts for every version of a cluster', async () => {
        await cluster(HIGH, VIDEO);
        await mark('grace', 'read', VIDEO);

        await expect(labels('ada')).resolves.toStrictEqual({ [HIGH]: ['grace'], [VIDEO]: ['grace'], [LOW]: [] });

        await mark('ada', 'read', HIGH);

        await expect(closed('ada', 'read')).resolves.toMatchObject({ items: [{ id: HIGH, readBy: ['grace'] }] });
    });

    it('is no longer labeled once it is restored, or its reader no longer followed', async () => {
        await mark('grace', 'read', HIGH, LOW);
        await write('DELETE', { ids: [HIGH] }, 'grace');

        await expect(labels('ada')).resolves.toMatchObject({ [HIGH]: [], [LOW]: ['grace'] });

        await follow('ada', 'grace', 'DELETE');

        await expect(labels('ada')).resolves.toMatchObject({ [HIGH]: [], [LOW]: [] });
    });

    it('changes nothing of which items the follower has, nor their order', async () => {
        const ids = async (): Promise<string[]> => (await readingView('ada')).items.map(({ id }) => id);
        const before = await ids();

        await mark('grace', 'read', VIDEO);

        await expect(ids()).resolves.toStrictEqual(before);
    });
});

describe('what is nobody else’s to know', () => {
    let ada = '';

    beforeEach(async () => {
        await addUser('ada');
        publishApp();
        ({ access_token: ada } = await connect('ada'));
        await follow('ada', 'grace');
    });

    it('is what a user would not read: it is as if they had done nothing', async () => {
        await cluster(HIGH, VIDEO);
        const before = await everything('ada', ada);

        await mark('grace', 'skipped', HIGH, LOW);

        await expect(everything('ada', ada)).resolves.toStrictEqual(before);

        // One they read and then would not is as one they read and then restored.
        await mark('grace', 'read', HIGH, LOW);
        await expect(everything('ada', ada)).resolves.not.toStrictEqual(before);
        await mark('grace', 'skipped', HIGH, LOW);

        await expect(everything('ada', ada)).resolves.toStrictEqual(before);
    });

    it('is whether a user would not read another version of a cluster they read', async () => {
        await mark('grace', 'read', HIGH);
        await cluster(HIGH, VIDEO);
        const before = await everything('ada', ada);

        await mark('grace', 'skipped', VIDEO);

        await expect(everything('ada', ada)).resolves.toStrictEqual(before);
    });

    it('is who follows anyone else', async () => {
        const before = await everything('ada', ada);

        await follow('grace', 'hedy');
        await follow('hedy', 'grace');

        await expect(everything('ada', ada)).resolves.toStrictEqual(before);
    });
});

describe('following over MCP', () => {
    let ada = '';

    beforeEach(async () => {
        publishApp();
        ({ access_token: ada } = await connect('ada'));
    });

    it('follows a person by name and stops, for whoever signed in alone', async () => {
        const followed = await useTool(ada, 'set_person_following', { name: 'Grace', following: true });

        expect(JSON.parse(followed.text)).toStrictEqual({ username: 'grace', following: true, followsYou: false });
        await expect(people('ada')).resolves.toMatchObject([{ following: true }, { following: false }]);
        await expect(people('hedy')).resolves.toMatchObject([
            { following: false, followsYou: false },
            { following: false, followsYou: false },
        ]);

        await useTool(ada, 'set_person_following', { name: 'grace', following: false });

        const { text } = await useTool(ada, 'list_people');
        expect(JSON.parse(text)).toMatchObject({ people: [{ following: false }, { following: false }] });
    });

    it('says who has read what it finds', async () => {
        await follow('ada', 'grace');
        await mark('grace', 'read', HIGH);

        const { text } = await useTool(ada, 'find_stories', { words: HIGH });

        expect(JSON.parse(text)).toMatchObject({ items: [{ readBy: ['grace'] }] });
    });

    it('says when nobody has the name', async () => {
        await expect(useTool(ada, 'set_person_following', { name: 'Nobody', following: true })).resolves.toStrictEqual({
            text: 'Nobody here has that name',
            isError: true,
        });
    });
});
