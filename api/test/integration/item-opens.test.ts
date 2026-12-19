import { type Closed, CLOSED, FOUND, PEOPLE, WHAT_WE_READ } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { ORIGIN, call, callAsUser } from '../helpers';
import { APPLE_SHOW, item, readingView, sources, write } from '../reading-view';

const ARTICLE = 'aaaaaaaaa1';
const EPISODE = 'aaaaaaaaa2';

function open(body: unknown): RequestInit<IncomingRequestCfProperties> {
    return {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify(body),
    };
}

async function opens(): Promise<{ username: string; itemId: string; place: string }[]> {
    const { itemOpen } = schema;
    return orm(env.DB)
        .select({ username: itemOpen.username, itemId: itemOpen.itemId, place: itemOpen.place })
        .from(itemOpen)
        .orderBy(itemOpen.itemId, itemOpen.username);
}

/** All that a user is answered that could tell of another's reading. */
async function answered(username: string): Promise<unknown> {
    const get = async (path: string): Promise<unknown> => (await callAsUser(path, {}, username)).json();
    const closed: Closed['items'] = valibot.parse(CLOSED, await get('/api/closed?state=read&tab=read')).items;
    return {
        view: await readingView(username),
        closed,
        found: valibot.parse(FOUND, await get('/api/search?q=title')),
        people: valibot.parse(PEOPLE, await get('/api/people')),
        whatWeRead: valibot.parse(WHAT_WE_READ, await get('/api/what-we-read')),
    };
}

describe('POST /api/item-opens', () => {
    beforeEach(async () => {
        await sources(['ada', 'grace']);
        const users = ['ada', 'grace'];
        await item(ARTICLE, 1, 90, { users });
        await item(EPISODE, 3, 80, { users });
    });

    it('records that an item was opened, by the link the user was given, and where they last were', async () => {
        const first = await callAsUser(
            '/api/item-opens',
            open({ link: `https://paper.example/${ARTICLE}`, place: 'tab' }),
        );
        await callAsUser('/api/item-opens', open({ link: `${APPLE_SHOW}?i=${EPISODE}`, place: 'left out' }));
        await callAsUser('/api/item-opens', open({ link: `https://paper.example/${ARTICLE}`, place: 'search' }));

        expect(first.status).toBe(204);
        await expect(opens()).resolves.toStrictEqual([
            { username: 'ada', itemId: ARTICLE, place: 'search' },
            { username: 'ada', itemId: EPISODE, place: 'left out' },
        ]);
    });

    it('records nothing for a link that is no item’s, as a show’s page is', async () => {
        const response = await callAsUser('/api/item-opens', open({ link: APPLE_SHOW, place: 'tab' }));

        expect(response.status).toBe(204);
        await expect(opens()).resolves.toStrictEqual([]);
    });

    it('changes nothing that the user, or anyone else, is answered', async () => {
        await write('PUT', { ids: [EPISODE], state: 'read' }, 'grace');
        const before = { ada: await answered('ada'), grace: await answered('grace') };

        await callAsUser('/api/item-opens', open({ link: `https://paper.example/${ARTICLE}`, place: 'tab' }), 'ada');

        await callAsUser(
            '/api/item-opens',
            open({ link: `https://paper.example/${ARTICLE}`, place: 'search' }),
            'grace',
        );
        await callAsUser('/api/item-opens', open({ link: `https://paper.example/${ARTICLE}`, place: 'tab' }), 'ada');

        await expect(opens()).resolves.toStrictEqual([
            { username: 'ada', itemId: ARTICLE, place: 'tab' },
            { username: 'grace', itemId: ARTICLE, place: 'search' },
        ]);
        await expect(answered('ada')).resolves.toStrictEqual(before.ada);
        await expect(answered('grace')).resolves.toStrictEqual(before.grace);
    });

    it('refuses anything else, and anyone not logged in', async () => {
        const link = `https://paper.example/${ARTICLE}`;
        const nowhere = await callAsUser('/api/item-opens', open({ link, place: 'the moon' }));
        const stranger = await call('/api/item-opens', open({ link, place: 'tab' }));

        expect(nowhere.status).toBe(400);
        expect(stranger.status).toBe(401);
        await expect(opens()).resolves.toStrictEqual([]);
    });
});
