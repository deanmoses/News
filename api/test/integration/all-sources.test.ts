import { ALL_SOURCES, type Day, type SharedSource } from '@news/shared';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { PARSER_VERSION } from '../../src/pipeline/feed';
import { ORIGIN, addFollows, addUser, call, callAsUser } from '../helpers';
import { connect, publishApp, useTool } from '../mcp';

// Every source that anyone follows, as ada is told of it while grace and hedy follow, stop and turn down. That a source
// is followed, and by whom, is for everyone to know; nothing else of what another user says of it is.

const PAPER = { name: 'The Paper', section: null, kind: 'read' } as const;
const MAGAZINE = { name: 'Magazine', section: null, kind: 'read' } as const;

beforeEach(async () => {
    await orm(env.DB)
        .insert(schema.source)
        .values([
            { id: 1, ...PAPER, feedUrl: 'https://paper.example/feed' },
            {
                id: 2,
                name: 'Channel',
                feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC1',
                kind: 'watch',
            },
            { id: 3, name: 'Show', feedUrl: 'https://audio.example/feed', kind: 'listen', applePodcastsId: 7 },
            { id: 4, ...MAGAZINE, feedUrl: 'https://magazine.example/boats/rss.xml' },
            { id: 5, ...MAGAZINE, feedUrl: 'https://magazine.example/tea/rss.xml' },
            { id: 6, ...MAGAZINE, feedUrl: 'https://magazine.example/trains/rss.xml' },
        ]);
    for (const username of ['ada', 'grace', 'hedy']) {
        await addUser(username);
    }
});

async function all(username = 'ada'): Promise<SharedSource[]> {
    return valibot.parse(ALL_SOURCES, await (await callAsUser('/api/sources', {}, username)).json()).sources;
}

async function press(method: 'PUT' | 'DELETE', source: object, username = 'ada'): Promise<Response> {
    const init = { method, headers: { origin: ORIGIN }, body: JSON.stringify(source) };
    return callAsUser('/api/settings/sources/following', init, username);
}

/** The ids of the feeds the user follows. */
async function feeds(username = 'ada'): Promise<number[]> {
    const { follow } = schema;
    const rows = await orm(env.DB).select().from(follow).where(eq(follow.username, username)).all();
    return rows
        .filter(({ active }) => active)
        .map(({ sourceId }) => sourceId)
        .toSorted((one, other) => one - other);
}

describe('every source', () => {
    it('is one that somebody follows, with who does, the most followed first and then by name', async () => {
        await addFollows('grace', { sourceId: 1 }, { sourceId: 2 }, { sourceId: 4 });
        await addFollows('hedy', { sourceId: 2 }, { sourceId: 5 });
        await addFollows('ada', { sourceId: 2 }, { sourceId: 3 });

        await expect(all()).resolves.toMatchObject([
            { name: 'Channel', following: true, followedBy: ['grace', 'hedy'] },
            { name: 'Magazine', following: false, followedBy: ['grace', 'hedy'] },
            { name: 'The Paper', following: false, followedBy: ['grace'] },
            { name: 'Show', following: true, followedBy: [] },
        ]);
    });

    it('is linked to where it is, once that can be told', async () => {
        await addFollows('grace', { sourceId: 1 }, { sourceId: 2 }, { sourceId: 3 }, { sourceId: 4 });
        await orm(env.DB)
            .insert(schema.item)
            .values({
                id: 'aaaaaaaaa1',
                sourceId: 1,
                title: 'A piece',
                link: 'https://www.paper.example/a/piece',
                summary: '',
                publishedOn: '2026-12-07' as Day,
            });

        const sites = (await all()).map(({ name, site }) => [name, site]);

        expect(sites).toStrictEqual([
            ['Channel', 'https://www.youtube.com/channel/UC1'],
            ['Magazine', null],
            ['The Paper', 'https://www.paper.example'],
            ['Show', 'https://podcasts.apple.com/podcast/id7'],
        ]);
    });

    it('has the icon of the site its latest item is on, where that site has one', async () => {
        await addFollows('grace', { sourceId: 1 }, { sourceId: 2 }, { sourceId: 3 });
        const published = { title: 'A piece', publishedOn: '2026-12-07' as Day };
        await orm(env.DB)
            .insert(schema.item)
            .values([
                { id: 'aaaaaaaaa1', sourceId: 1, link: 'https://www.paper.example/a/piece', ...published },
                { id: 'aaaaaaaaa2', sourceId: 3, link: 'https://audio.example/1.mp3', ...published },
            ]);
        await orm(env.DB)
            .insert(schema.siteIcon)
            .values([
                { host: 'www.paper.example', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
                { host: 'audio.example', dataUrl: null },
            ]);

        const icons = (await all()).map(({ name, icon }) => [name, icon]);

        expect(icons).toStrictEqual([
            ['Channel', null],
            ['The Paper', '/api/icon/www.paper.example'],
            ['Show', null],
        ]);
    });

    it('does not count one who was removed', async () => {
        await addFollows('grace', { sourceId: 1 });
        await orm(env.DB).update(schema.user).set({ removedAt: schema.NOW }).where(eq(schema.user.username, 'grace'));

        await expect(all()).resolves.toStrictEqual([]);
    });

    it('is told to nobody who is not logged in', async () => {
        expect((await call('/api/sources')).status).toBe(401);
    });
});

describe('following a source from there', () => {
    it('takes every feed of it that anyone follows, for the user alone, and stops them all', async () => {
        await addFollows('grace', { sourceId: 4 }, { sourceId: 5 });

        expect((await press('PUT', MAGAZINE)).status).toBe(200);

        await expect(feeds()).resolves.toStrictEqual([4, 5]);
        await expect(feeds('hedy')).resolves.toStrictEqual([]);

        expect((await press('DELETE', MAGAZINE)).status).toBe(200);

        await expect(feeds()).resolves.toStrictEqual([]);
        await expect(feeds('grace')).resolves.toStrictEqual([4, 5]);
    });

    it('starts a check for the user alone when it has brought what is yet to be scored, and not otherwise', async () => {
        // Every feed has just answered, so that none is to be asked.
        await orm(env.DB).update(schema.source).set({ feedCollectedAt: schema.NOW, feedParser: PARSER_VERSION });
        const runs = async (): Promise<(string | null)[]> => {
            const rows = await orm(env.DB).select().from(schema.run).all();
            return rows.map(({ username }) => username);
        };
        await addFollows('grace', { sourceId: 1 }, { sourceId: 2 }, { sourceId: 4 });
        await press('PUT', MAGAZINE);
        await expect(runs()).resolves.toStrictEqual([]);

        await orm(env.DB)
            .insert(schema.item)
            .values({
                id: 'aaaaaaaaa1',
                sourceId: 1,
                title: 'A',
                link: 'https://paper.example/a',
                publishedOn: '2026-12-07' as Day,
            });
        await press('PUT', PAPER);
        await expect(runs()).resolves.toStrictEqual(['ada']);

        // One is going already, which does not stop them from following.
        expect((await press('PUT', { name: 'Channel', section: null, kind: 'watch' })).status).toBe(200);
        expect((await press('DELETE', PAPER)).status).toBe(200);
        await expect(runs()).resolves.toStrictEqual(['ada']);
    });

    it('can be undone by the last to follow it', async () => {
        await addFollows('ada', { sourceId: 4 }, { sourceId: 5 });

        await press('DELETE', MAGAZINE);
        await expect(all()).resolves.toMatchObject([{ ...MAGAZINE, following: false, followedBy: [] }]);
        await expect(all('grace')).resolves.toStrictEqual([]);
        await press('PUT', MAGAZINE);

        await expect(feeds()).resolves.toStrictEqual([4, 5]);
    });

    it('leaves a feed the user gave a reason for stopping, unless there is no other', async () => {
        await addFollows('grace', { sourceId: 1 }, { sourceId: 4 }, { sourceId: 5 });
        await addFollows(
            'ada',
            { sourceId: 1, active: false, inactiveReason: 'Dull' },
            { sourceId: 5, active: false, inactiveReason: 'No tea' },
        );

        await press('PUT', MAGAZINE);
        await press('PUT', PAPER);

        await expect(feeds()).resolves.toStrictEqual([1, 4]);
    });

    it('refuses a source that nobody follows, as one that is not there', async () => {
        await addFollows('grace', { sourceId: 1, active: false, inactiveReason: 'Dull' });

        const [turnedDown, unknown] = [await press('PUT', PAPER), await press('PUT', { ...PAPER, name: 'Nothing' })];

        expect([turnedDown.status, unknown.status]).toStrictEqual([404, 404]);
        await expect(turnedDown.text()).resolves.toBe(await unknown.text());
    });
});

describe('the sections of a publication', () => {
    beforeEach(async () => {
        const { source } = schema;
        for (const [id, section] of [
            [4, 'Boats'],
            [5, 'Tea'],
            [6, 'Trains'],
        ] as const) {
            await orm(env.DB).update(source).set({ section }).where(eq(source.id, id));
        }
        await addFollows('grace', { sourceId: 4 }, { sourceId: 5 });
        await addFollows('ada', { sourceId: 5 });
    });

    it('are each a source, followed and stopped apart', async () => {
        await expect(all()).resolves.toMatchObject([
            { name: 'Magazine', section: 'Tea', following: true, followedBy: ['grace'] },
            { name: 'Magazine', section: 'Boats', following: false, followedBy: ['grace'] },
        ]);

        await press('PUT', { ...MAGAZINE, section: 'Boats' });
        await press('DELETE', { ...MAGAZINE, section: 'Tea' });

        await expect(feeds()).resolves.toStrictEqual([4]);
        await expect(feeds('grace')).resolves.toStrictEqual([4, 5]);
    });

    it('are all on the site of the publication, one that has brought nothing yet included', async () => {
        await orm(env.DB)
            .insert(schema.item)
            .values({
                id: 'aaaaaaaaa1',
                sourceId: 4,
                title: 'A boat',
                link: 'https://www.magazine.example/boats/a',
                publishedOn: '2026-12-07' as Day,
            });

        const sites = (await all()).map(({ section, site }) => [section, site]);

        expect(sites).toStrictEqual([
            ['Tea', 'https://www.magazine.example'],
            ['Boats', 'https://www.magazine.example'],
        ]);
    });

    it('have a priority each, for the user alone, and so has a source of another kind with the same title', async () => {
        await orm(env.DB)
            .update(schema.source)
            .set({ name: 'Magazine', section: 'Tea' })
            .where(eq(schema.source.id, 2));
        await addFollows('ada', { sourceId: 2 }, { sourceId: 4 });
        const init = {
            method: 'PUT',
            headers: { origin: ORIGIN },
            body: JSON.stringify({ ...MAGAZINE, section: 'Tea', priority: 'favorite' }),
        };

        expect((await callAsUser('/api/settings/sources/priority', init)).status).toBe(200);

        const favorites = (its: SharedSource[]): string[] =>
            its
                .filter(({ priority }) => priority === 'favorite')
                .map(({ kind, section }) => `${kind} ${String(section)}`);
        expect(favorites(await all())).toStrictEqual(['read Tea']);
        expect(favorites(await all('grace'))).toStrictEqual([]);
    });
});

describe('the priority of a source', () => {
    async function prioritize(body: object, username = 'ada'): Promise<Response> {
        const init = { method: 'PUT', headers: { origin: ORIGIN }, body: JSON.stringify(body) };
        return callAsUser('/api/settings/sources/priority', init, username);
    }

    it('is set on all the user follows of it, for them alone, and outlasts their stopping it', async () => {
        await addFollows('ada', { sourceId: 4 }, { sourceId: 5 });
        await addFollows('grace', { sourceId: 4 }, { sourceId: 6 });

        expect((await prioritize({ ...MAGAZINE, priority: 'favorite' })).status).toBe(200);

        await expect(all()).resolves.toMatchObject([
            {
                priority: 'favorite',
                feedUrls: ['https://magazine.example/boats/rss.xml', 'https://magazine.example/tea/rss.xml'],
            },
        ]);
        await expect(all('grace')).resolves.toMatchObject([{ priority: 'normal' }]);

        await press('DELETE', MAGAZINE);

        await expect(all()).resolves.toMatchObject([{ following: false, priority: 'favorite' }]);

        await press('PUT', MAGAZINE);
        await prioritize({ ...MAGAZINE, priority: 'normal' });

        await expect(all()).resolves.toMatchObject([{ following: true, priority: 'normal' }]);
    });

    it('is refused for a source the user does not follow, and when there is no such priority', async () => {
        await addFollows('grace', { sourceId: 1 });

        const unfollowed = await prioritize({ ...PAPER, priority: 'favorite' });
        const unknown = await prioritize({ ...PAPER, priority: 'best' }, 'grace');

        expect([unfollowed.status, unknown.status]).toStrictEqual([409, 400]);
        await expect(all('grace')).resolves.toMatchObject([{ priority: 'normal' }]);
    });
});

describe('describing a source', () => {
    async function describeIt(body: object, username = 'ada'): Promise<Response> {
        const init = { method: 'PUT', headers: { origin: ORIGIN }, body: JSON.stringify(body) };
        return callAsUser('/api/settings/sources/description', init, username);
    }

    it('says it of every feed of that title and kind, for everyone, and records it once', async () => {
        await addFollows('grace', { sourceId: 4 }, { sourceId: 5 });
        await addFollows('hedy', { sourceId: 6, active: false, inactiveReason: 'Dull' });
        const description = 'Boats, tea and trains';

        expect((await describeIt({ name: 'Magazine', kind: 'read', description, why: 'It had none' })).status).toBe(
            200,
        );

        await expect(all('hedy')).resolves.toMatchObject([{ name: 'Magazine', description }]);
        const rows = await orm(env.DB).select().from(schema.source).where(eq(schema.source.name, 'Magazine')).all();
        expect(rows.map((row) => row.description)).toStrictEqual([description, description, description]);
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            { username: 'ada', operation: 'source.describe', subjectId: 4, why: 'It had none' },
        ]);
    });

    it('refuses one that only others turned down as one that is not there, and what is no short line', async () => {
        await addFollows('grace', { sourceId: 1, active: false, inactiveReason: 'Dull' }, { sourceId: 4 });

        const magazine = { name: 'Magazine', kind: 'read' };
        const statuses = [];
        for (const body of [
            { name: 'The Paper', kind: 'read', description: 'News' },
            { ...magazine, kind: 'watch', description: 'News' },
            { ...magazine, description: ' ' },
            { ...magazine, description: 'Two\nlines' },
            { ...magazine, description: 'x'.repeat(81) },
        ]) {
            statuses.push((await describeIt(body)).status);
        }

        expect(statuses).toStrictEqual([404, 404, 400, 400, 400]);
    });

    it('can be asked of a connected app', async () => {
        publishApp();
        await addFollows('grace', { sourceId: 4 });
        const { access_token: token } = await connect('ada');

        await useTool(token, 'describe_source', { source: 'magazine', kind: 'read', description: 'Boats and tea' });

        await expect(all()).resolves.toMatchObject([{ name: 'Magazine', description: 'Boats and tea' }]);
        const { text } = await useTool(token, 'list_sources');
        expect(JSON.parse(text)).toMatchObject({ notFollowed: [{ description: 'Boats and tea' }] });
    });
});

describe('what is nobody else’s to know of a source', () => {
    let ada = '';

    /** All that the site and a connected app answer ada of the sources. */
    async function everything(): Promise<unknown> {
        const asked = { source: 'paper', following: true, why: 'Said so' };
        return {
            sources: await all(),
            settings: await (await callAsUser('/api/settings')).json(),
            changes: await (await callAsUser('/api/settings/changes')).json(),
            tools: [await useTool(ada, 'list_sources'), await useTool(ada, 'set_source_following', asked)],
        };
    }

    /** A change grace makes to one of the sources, as the site has her make it. */
    async function grace(method: 'PUT' | 'DELETE', path: string, body: object): Promise<void> {
        const init = { method, headers: { origin: ORIGIN }, body: JSON.stringify(body) };
        expect((await callAsUser(`/api/settings/sources/${path}`, init, 'grace')).status).toBe(200);
    }

    beforeEach(async () => {
        publishApp();
        ({ access_token: ada } = await connect('ada'));
        await addFollows('hedy', { sourceId: 2 });
    });

    it.each(['favorite', 'always shown'])('is that it is %s to them', async (priority) => {
        await addFollows('grace', { sourceId: 1 }, { sourceId: 2 });
        const before = await everything();

        await grace('PUT', '1/priority', { priority });
        await grace('PUT', '2/priority', { priority });

        await expect(everything()).resolves.toStrictEqual(before);
    });

    it('is that they stopped it or turned it down, and why', async () => {
        const untouched = await everything();

        await addFollows('grace', { sourceId: 1 }, { sourceId: 2, active: false, inactiveReason: 'Too loud' });
        await grace('PUT', '1/inactive', { reason: 'Dull' });

        await expect(everything()).resolves.toStrictEqual(untouched);
        expect(
            (
                await callAsUser('/api/settings/sources/1/name', {
                    method: 'PUT',
                    headers: { origin: ORIGIN },
                    body: JSON.stringify({ name: 'Mine' }),
                })
            ).status,
        ).toBe(404);
    });

    it('is that one being added was turned down: it is added as if it were new', async () => {
        await addFollows('grace', { sourceId: 1, active: false, inactiveReason: 'Dull' });
        const feed = `<rss version="2.0"><channel><item><title>A piece</title><link>https://paper.example/a</link>
            <pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
        const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(feed));
        asked.mockClear();
        const body = { name: 'A paper', feedUrl: 'https://paper.example/feed', kind: 'read', cadence: 'daily' };

        const response = await callAsUser('/api/settings/sources', {
            method: 'POST',
            headers: { origin: ORIGIN },
            body: JSON.stringify(body),
        });

        expect(response.status).toBe(201);
        await expect(response.json()).resolves.toMatchObject({ ...body, active: true, inactiveReason: null });
        expect(asked.mock.calls).toHaveLength(1);
        await expect(all()).resolves.toMatchObject([{ name: 'A paper', followedBy: [] }, { name: 'Channel' }]);
    });
});
