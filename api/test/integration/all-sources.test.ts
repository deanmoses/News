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
const MAGAZINE = { name: 'Magazine', kind: 'read' } as const;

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
            { id: 4, ...MAGAZINE, section: 'Boats', feedUrl: 'https://magazine.example/boats/rss.xml' },
            { id: 5, ...MAGAZINE, section: 'Tea', feedUrl: 'https://magazine.example/tea/rss.xml' },
            { id: 6, ...MAGAZINE, section: 'Trains', feedUrl: 'https://magazine.example/trains/rss.xml' },
        ]);
    for (const username of ['ada', 'grace', 'hedy']) {
        await addUser(username);
    }
});

async function all(username = 'ada'): Promise<SharedSource[]> {
    return valibot.parse(ALL_SOURCES, await (await callAsUser('/api/sources', {}, username)).json()).sources;
}

/** Follows the source with that id, or stops, as its button does. */
async function press(method: 'PUT' | 'DELETE', id: number, username = 'ada'): Promise<Response> {
    const init = { method, headers: { origin: ORIGIN }, body: '{}' };
    return callAsUser(`/api/settings/sources/${String(id)}/following`, init, username);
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
        await addFollows('hedy', { sourceId: 2 }, { sourceId: 4 });
        await addFollows('ada', { sourceId: 2 }, { sourceId: 3 });

        await expect(all()).resolves.toMatchObject([
            { id: 2, name: 'Channel', following: true, followedBy: ['grace', 'hedy'] },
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
    it('is for the user alone, and so is stopping it', async () => {
        await addFollows('grace', { sourceId: 4 }, { sourceId: 5 });

        expect((await press('PUT', 4)).status).toBe(200);

        await expect(feeds()).resolves.toStrictEqual([4]);
        await expect(feeds('hedy')).resolves.toStrictEqual([]);

        expect((await press('DELETE', 4)).status).toBe(200);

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
        await press('PUT', 4);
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
        await press('PUT', 1);
        await expect(runs()).resolves.toStrictEqual(['ada']);

        // One is going already, which does not stop them from following.
        expect((await press('PUT', 2)).status).toBe(200);
        expect((await press('DELETE', 1)).status).toBe(200);
        await expect(runs()).resolves.toStrictEqual(['ada']);
    });

    it('can be undone by the last to follow it', async () => {
        await addFollows('ada', { sourceId: 4, priority: 'favorite' });

        await press('DELETE', 4);
        await expect(all()).resolves.toMatchObject([{ id: 4, following: false, priority: 'favorite', followedBy: [] }]);
        await expect(all('grace')).resolves.toStrictEqual([]);
        await press('PUT', 4);

        await expect(all()).resolves.toMatchObject([{ id: 4, following: true, priority: 'favorite' }]);
    });

    it('keeps the reason the user gave for stopping it before', async () => {
        await addFollows('ada', { sourceId: 1, active: false, inactiveReason: 'Dull' });

        await press('DELETE', 1);

        const { follow } = schema;
        await expect(orm(env.DB).select().from(follow).all()).resolves.toMatchObject([{ inactiveReason: 'Dull' }]);
    });

    it('refuses a source that nobody follows, as one that is not there', async () => {
        await addFollows('grace', { sourceId: 1, active: false, inactiveReason: 'Dull' });

        const [turnedDown, unknown] = [await press('PUT', 1), await press('PUT', 99)];

        expect([turnedDown.status, unknown.status]).toStrictEqual([404, 404]);
        await expect(turnedDown.text()).resolves.toBe(await unknown.text());
    });
});

describe('the sections of a publication', () => {
    beforeEach(async () => {
        await addFollows('grace', { sourceId: 4 }, { sourceId: 5 });
        await addFollows('ada', { sourceId: 5 });
    });

    it('are each a source, followed and stopped apart', async () => {
        await expect(all()).resolves.toMatchObject([
            { name: 'Magazine', section: 'Tea', following: true, followedBy: ['grace'] },
            { name: 'Magazine', section: 'Boats', following: false, followedBy: ['grace'] },
        ]);

        await press('PUT', 4);
        await press('DELETE', 5);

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
});

describe('the priority of a source', () => {
    async function prioritize(id: number, priority: string, username = 'ada'): Promise<Response> {
        const init = { method: 'PUT', headers: { origin: ORIGIN }, body: JSON.stringify({ priority }) };
        return callAsUser(`/api/settings/sources/${String(id)}/priority`, init, username);
    }

    it('is of one section, for the user alone', async () => {
        await addFollows('ada', { sourceId: 4 }, { sourceId: 5 });
        await addFollows('grace', { sourceId: 4 });

        expect((await prioritize(4, 'favorite')).status).toBe(200);

        const prioritiesOf = (its: SharedSource[]): [number | null, string][] =>
            its.map(({ id, priority }) => [id, priority]);
        expect(prioritiesOf(await all())).toStrictEqual([
            [4, 'favorite'],
            [5, 'normal'],
        ]);
        expect(prioritiesOf(await all('grace'))).toStrictEqual([
            [4, 'normal'],
            [5, 'normal'],
        ]);
    });

    it('is refused for a source the user does not follow, and when there is no such priority', async () => {
        await addFollows('grace', { sourceId: 1 });

        const unfollowed = await prioritize(1, 'favorite');
        const unknown = await prioritize(1, 'best', 'grace');

        expect([unfollowed.status, unknown.status]).toStrictEqual([409, 400]);
        await expect(all('grace')).resolves.toMatchObject([{ priority: 'normal' }]);
    });
});

describe('describing a source', () => {
    async function describeIt(id: number, body: object): Promise<Response> {
        const init = { method: 'PUT', headers: { origin: ORIGIN }, body: JSON.stringify(body) };
        return callAsUser(`/api/settings/sources/${String(id)}/description`, init);
    }

    it('says it of that one, for everyone, and records it', async () => {
        await addFollows('grace', { sourceId: 4 }, { sourceId: 5 });
        const description = 'Boats and those who live on them';

        expect((await describeIt(4, { description, why: 'It had none' })).status).toBe(200);

        await expect(all('hedy')).resolves.toMatchObject([
            { id: 4, description },
            { id: 5, description: null },
        ]);
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            { username: 'ada', operation: 'source.describe', subjectId: 4, why: 'It had none' },
        ]);
    });

    it('refuses one that only others turned down as one that is not there, and what is no short line', async () => {
        await addFollows('grace', { sourceId: 1, active: false, inactiveReason: 'Dull' }, { sourceId: 4 });

        const statuses = [];
        for (const [id, description] of [
            [1, 'News'],
            [99, 'News'],
            [4, ' '],
            [4, 'Two\nlines'],
            [4, 'x'.repeat(81)],
        ] as const) {
            statuses.push((await describeIt(id, { description })).status);
        }

        expect(statuses).toStrictEqual([404, 404, 400, 400, 400]);
    });

    it('can be asked of a connected app', async () => {
        publishApp();
        await addFollows('grace', { sourceId: 4 });
        const { access_token: token } = await connect('ada');

        await useTool(token, 'describe_source', {
            source: 'magazine: boats',
            kind: 'read',
            description: 'Boats and tea',
        });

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

    it('is that one they turned down has the title or the address another is given', async () => {
        await addFollows('ada', { sourceId: 4 });
        await addFollows('grace', { sourceId: 1, active: false, inactiveReason: 'Dull' });
        const moved = { title: 'A boat', publishedOn: '2026-12-07' as Day };
        await orm(env.DB)
            .insert(schema.item)
            .values({ id: 'aaaaaaaaa1', sourceId: 4, link: 'https://magazine.example/boats/a', ...moved });
        await orm(env.DB).insert(schema.itemGuid).values({ sourceId: 4, guid: 'boat', itemId: 'aaaaaaaaa1' });
        vi.spyOn(globalThis, 'fetch').mockImplementation(
            async () =>
                new Response(`<rss version="2.0"><channel><item><title>A boat</title>
                    <link>https://paper.example/boat</link><guid>boat</guid><pubDate>Mon, 07 Dec 2026 09:00:00 GMT</pubDate></item></channel></rss>`),
        );
        const send = async (path: string, body: object): Promise<number> => {
            const init = { method: 'PUT', headers: { origin: ORIGIN }, body: JSON.stringify(body) };
            return (await callAsUser(`/api/settings/sources/4/${path}`, init)).status;
        };

        await expect(send('name', { name: PAPER.name })).resolves.toBe(200);
        await expect(send('address', { feedUrl: 'https://paper.example/feed' })).resolves.toBe(200);

        await expect(all()).resolves.toMatchObject([
            { name: 'Channel' },
            { id: 4, name: PAPER.name, feedUrl: 'https://paper.example/feed' },
        ]);
        // Grace's own record stands, of a source apart.
        const settings = await callAsUser('/api/settings', {}, 'grace');
        const { sources } = await settings.json<{ sources: { id: number; feedUrl: string }[] }>();
        expect(sources).toMatchObject([
            { id: 1, inactiveReason: 'Dull', feedUrl: 'https://paper.example/feed#1' },
            { id: 2 },
            { id: 4, active: false, inactiveReason: null },
        ]);
        await expect(
            orm(env.DB).select().from(schema.settingsChange).where(eq(schema.settingsChange.subjectId, 1)).all(),
        ).resolves.toStrictEqual([]);
    });
});
