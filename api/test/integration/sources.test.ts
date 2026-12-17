import {
    type Day,
    type Moment,
    SETTINGS,
    SETTINGS_CHANGES,
    type SettingsChange,
    SOURCE,
    type Source,
} from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { storeItems } from '../../src/pipeline/store';
import { addFollows, call, callAsUser } from '../helpers';

const FEED = 'https://paper.example/feed';
const NEW = { name: 'Paper', feedUrl: FEED, kind: 'read', cadence: 'weekly' } as const;

/** The sites that answer: each address in `feeds` with a feed of one item, and nothing else. */
function world(...feeds: string[]): void {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const { url } = new Request(input);
        if (!feeds.includes(url)) {
            return new Response('<html><body>Not here</body></html>', { status: url.includes('blocked') ? 403 : 200 });
        }
        return new Response(
            `<?xml version="1.0"?><rss version="2.0"><channel><title>Paper</title><item><title>A piece</title>
<link>${url}/a</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`,
            { headers: { 'Content-Type': 'application/rss+xml', etag: '"1"' } },
        );
    });
}

async function send(method: string, path: string, body?: unknown): Promise<Response> {
    return callAsUser(`/api/settings/sources${path}`, {
        method,
        headers: { 'content-type': 'application/json', origin: 'http://localhost:8787' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
}

/** The source an operation answered, which it must have done with `status`. */
async function done(method: string, path: string, body?: unknown, status = 200): Promise<Source> {
    const response = await send(method, path, body);
    expect(response.status).toBe(status);
    return valibot.parse(SOURCE, await response.json());
}

async function refusal(method: string, path: string, body?: unknown): Promise<[number, string]> {
    const response = await send(method, path, body);
    const { errorMessage } = await response.json<{ errorMessage: string }>();
    return [response.status, errorMessage];
}

async function sources(): Promise<Source[]> {
    const response = await callAsUser('/api/settings');
    return valibot.parse(SETTINGS, await response.json()).sources;
}

async function changes(): Promise<SettingsChange[]> {
    const response = await callAsUser('/api/settings/changes');
    return valibot.parse(SETTINGS_CHANGES, await response.json()).changes;
}

/** Stores sources as they are given, which ada then follows, without going through an operation. */
async function stored(...rows: (typeof schema.source.$inferInsert)[]): Promise<void> {
    const added = await orm(env.DB).insert(schema.source).values(rows).returning({ id: schema.source.id });
    await addFollows('ada', ...added.map(({ id }) => ({ sourceId: id })));
}

beforeEach(async () => {
    await orm(env.DB).insert(schema.user).values({ username: 'ada' });
});

describe('adding a source', () => {
    it('needs the user, and a write from the site itself', async () => {
        const init = { method: 'POST', body: JSON.stringify(NEW) };

        const anonymous = await call('/api/settings/sources', init);
        const elsewhere = await callAsUser('/api/settings/sources', {
            ...init,
            headers: { origin: 'https://evil.example' },
        });

        expect([anonymous.status, elsewhere.status]).toStrictEqual([401, 403]);
    });

    it('asks the feed once, adds the source and records who added it and why', async () => {
        world(FEED);

        const added = await done('POST', '', { ...NEW, why: 'Recommended by a friend.' }, 201);

        expect(added).toStrictEqual({
            id: 1,
            ...NEW,
            section: null,
            active: true,
            inactiveReason: null,
            priority: 'normal',
            applePodcastsId: null,
            description: null,
        });
        await expect(sources()).resolves.toStrictEqual([added]);
        await expect(changes()).resolves.toMatchObject([
            {
                username: 'ada',
                via: 'session',
                operation: 'source.add',
                subject: 'source',
                subjectId: 1,
                before: null,
                after: { name: 'Paper', feedUrl: FEED, active: true },
                why: 'Recommended by a friend.',
            },
        ]);
    });

    it.for([
        {
            name: 'a page that is not a feed',
            feedUrl: 'https://paper.example/about',
            says: 'did not answer with a feed',
        },
        { name: 'a site that refuses', feedUrl: 'https://blocked.example/feed', says: 'HTTP 403' },
    ])('refuses $name, and adds nothing', async ({ feedUrl, says }) => {
        world(FEED);

        const [status, message] = await refusal('POST', '', { ...NEW, feedUrl });

        expect(status).toBe(400);
        expect(message).toContain(says);
        await expect(sources()).resolves.toStrictEqual([]);
        await expect(changes()).resolves.toStrictEqual([]);
    });

    it.for([
        { name: 'a login', feedUrl: 'https://ada:hunter2@paper.example/feed', says: 'a login' },
        { name: 'a secret', feedUrl: 'https://paper.example/feed?auth=hunter2', says: '"auth"' },
        {
            name: 'a private format',
            feedUrl: 'https://api.substack.com/feed/podcast/1/private/hunter2.rss',
            says: 'Substack',
        },
    ])('refuses an address with $name, to follow or turn down, and asks no site', async ({ feedUrl, says }) => {
        world(feedUrl);

        const [followed, message] = await refusal('POST', '', { ...NEW, feedUrl });
        const [turnedDown] = await refusal('POST', '', { ...NEW, feedUrl, inactiveReason: 'Dull' });

        expect([followed, turnedDown]).toStrictEqual([400, 400]);
        expect(message).toContain(says);
        expect(message).not.toContain('hunter2');
        expect(fetch).not.toHaveBeenCalled();
        await expect(sources()).resolves.toStrictEqual([]);
        await expect(changes()).resolves.toStrictEqual([]);
    });

    it('adds a feed whose address has an ordinary parameter', async () => {
        const feedUrl = 'https://www.youtube.com/feeds/videos.xml?channel_id=UCabc';
        world(feedUrl);

        await expect(done('POST', '', { ...NEW, feedUrl }, 201)).resolves.toMatchObject({ feedUrl });
    });

    it('adds one that was turned down without asking its feed, turned off with the reason', async () => {
        const added = await done('POST', '', { ...NEW, inactiveReason: 'Mostly round-ups.' }, 201);

        expect(added).toMatchObject({ active: false, inactiveReason: 'Mostly round-ups.' });
        await expect(changes()).resolves.toMatchObject([{ operation: 'source.add', why: 'Mostly round-ups.' }]);
    });

    it.for([
        { name: 'a feed the user has', body: NEW, status: 409 },
        {
            name: 'a title that another has, in any capitals',
            body: { ...NEW, name: 'PAPER', feedUrl: 'https://other.example/feed' },
            status: 409,
        },
        {
            name: 'no cadence',
            body: { name: 'Paper', feedUrl: 'https://other.example/feed', kind: 'read' },
            status: 400,
        },
        { name: 'a blank name', body: { ...NEW, feedUrl: 'https://other.example/feed', name: ' ' }, status: 400 },
        { name: 'an address not on the web', body: { ...NEW, feedUrl: 'ftp://other.example/feed' }, status: 400 },
        {
            name: 'a key it does not know',
            body: { ...NEW, feedUrl: 'https://other.example/feed', url: 'x' },
            status: 400,
        },
        {
            name: 'an Apple Podcasts id on what is not a podcast',
            body: { ...NEW, name: 'Other', feedUrl: 'https://other.example/feed', applePodcastsId: 7 },
            status: 400,
        },
    ])('refuses $name', async ({ body, status }) => {
        world('https://other.example/feed');
        await stored(NEW);

        const [answered] = await refusal('POST', '', body);

        expect(answered).toBe(status);
        await expect(sources()).resolves.toHaveLength(1);
    });
});

describe('changing a source', () => {
    beforeEach(async () => {
        await stored(
            { ...NEW, feedEtag: '"1"', feedParser: 1, feedCollectedAt: '2026-12-01T13:00:00.000Z' as Moment },
            {
                name: 'Show',
                feedUrl: 'https://show.example/feed',
                kind: 'listen',
                cadence: 'weekly',
                applePodcastsId: 7,
            },
            { ...NEW, section: 'Science', feedUrl: 'https://paper.example/science' },
        );
    });

    it('renames it, and records each side of the change', async () => {
        await expect(done('PUT', '/1/name', { name: 'The Paper' })).resolves.toMatchObject({
            id: 1,
            name: 'The Paper',
        });

        await expect(changes()).resolves.toMatchObject([
            {
                operation: 'source.rename',
                subjectId: 1,
                before: { name: 'Paper' },
                after: { name: 'The Paper' },
                why: null,
            },
        ]);
    });

    it('names a part of a publication by its section, and the whole without one', async () => {
        await expect(done('PUT', '/1/name', { name: 'Paper', section: 'Boats' })).resolves.toMatchObject({
            name: 'Paper',
            section: 'Boats',
        });
        await expect(done('PUT', '/1/name', { name: 'Paper' })).resolves.toMatchObject({ section: null });
    });

    it('records nothing when asked for what is already so', async () => {
        await done('PUT', '/1/name', { name: 'Paper' });
        await done('PUT', '/1/cadence', { cadence: 'weekly' });
        await done('PUT', '/1/following');

        await expect(changes()).resolves.toStrictEqual([]);
    });

    it('changes its cadence and its kind, and a podcast that stops being one loses its Apple Podcasts id', async () => {
        await expect(done('PUT', '/1/cadence', { cadence: 'monthly' })).resolves.toMatchObject({ cadence: 'monthly' });
        await expect(done('PUT', '/2/kind', { kind: 'watch' })).resolves.toMatchObject({
            kind: 'watch',
            applePodcastsId: null,
        });
    });

    it('sets and clears a podcast’s Apple Podcasts id, and refuses one on anything else', async () => {
        await expect(done('PUT', '/2/apple-podcasts-id', { applePodcastsId: 9 })).resolves.toMatchObject({
            applePodcastsId: 9,
        });
        await expect(done('DELETE', '/2/apple-podcasts-id')).resolves.toMatchObject({ applePodcastsId: null });
        await expect(refusal('PUT', '/1/apple-podcasts-id', { applePodcastsId: 9 })).resolves.toStrictEqual([
            400,
            expect.any(String),
        ]);
        await expect(changes()).resolves.toMatchObject([
            { operation: 'source.clear_apple_podcasts_id' },
            { operation: 'source.set_apple_podcasts_id' },
        ]);
    });

    it('turns it off only with a reason, which is why the change was made, and back on', async () => {
        await expect(refusal('PUT', '/1/inactive', {})).resolves.toStrictEqual([400, expect.any(String)]);

        await expect(done('PUT', '/1/inactive', { reason: 'Went quiet.' })).resolves.toMatchObject({
            active: false,
            inactiveReason: 'Went quiet.',
        });
        await expect(done('PUT', '/1/inactive', { reason: 'Stopped publishing.' })).resolves.toMatchObject({
            inactiveReason: 'Stopped publishing.',
        });
        await expect(done('PUT', '/1/following', { why: 'It is back.' })).resolves.toMatchObject({
            active: true,
            inactiveReason: null,
        });

        await expect(changes()).resolves.toMatchObject([
            { operation: 'source.turn_on', why: 'It is back.' },
            { operation: 'source.turn_off', why: 'Stopped publishing.' },
            { operation: 'source.turn_off', why: 'Went quiet.', before: { active: true }, after: { active: false } },
        ]);
    });

    it("sets its priority and clears it, and no other source's", async () => {
        await done('PUT', '/1/priority', { priority: 'always shown' });

        const set = await sources();
        expect(set.map(({ priority }) => priority)).toStrictEqual(['always shown', 'normal', 'normal']);
        await expect(done('DELETE', '/1/priority')).resolves.toMatchObject({ priority: 'normal' });
        await expect(changes()).resolves.toMatchObject([
            { operation: 'source.clear_priority', subjectId: 1 },
            { operation: 'source.set_priority', subjectId: 1 },
        ]);
    });

    it('refuses a priority of normal, which is what clearing one is for', async () => {
        await expect(refusal('PUT', '/1/priority', { priority: 'normal' })).resolves.toStrictEqual([
            400,
            expect.any(String),
        ]);
    });

    it.for([
        { name: 'a section its publication has', path: '/1/name', body: { name: 'Paper', section: 'science' } },
        { name: 'a name that reads as that section', path: '/1/name', body: { name: 'Paper: Science' } },
        { name: 'a kind in which another has its title', path: '/4/kind', body: { kind: 'read' } },
    ])('refuses it $name', async ({ path, body }) => {
        await stored({ ...NEW, kind: 'watch', feedUrl: 'https://paper.example/videos' });

        await expect(refusal('PUT', path, body)).resolves.toStrictEqual([
            409,
            expect.stringContaining('There is already a source called Paper'),
        ]);
        await expect(changes()).resolves.toStrictEqual([]);
    });

    it.for(['/9/name', '/x/name', '/1/colour'])('answers 404 for %s', async (path) => {
        const response = await send('PUT', path, { name: 'The Paper' });

        expect(response.status).toBe(404);
    });

    it('records the token a change came in with', async () => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('access-token'));
        await orm(env.DB)
            .insert(schema.accessToken)
            .values({ tokenHash: new Uint8Array(digest).toHex(), username: 'ada', name: 'scripts', scope: 'full' });

        const response = await call('/api/settings/sources/1/cadence', {
            method: 'PUT',
            headers: { authorization: 'Bearer access-token' },
            body: JSON.stringify({ cadence: 'daily' }),
        });

        expect(response.status).toBe(200);
        await expect(changes()).resolves.toMatchObject([{ username: 'ada', via: 'token', tokenName: 'scripts' }]);
    });
});

describe('moving a source to a new address', () => {
    const MOVED = 'https://cast.example/paper.rss';
    const DAY = 'Mon, 07 Dec 2026 09:00:00 GMT';

    /** Has a feed of these stories at the new address: the title, link, guid and time of each. */
    function feedOf(...stories: [title: string, link: string, guid?: string, at?: string][]): void {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
            const items = stories.map(
                ([title, link, guid = '', at = DAY]) =>
                    `<item><title>${title}</title><link>${link}</link><guid>${guid}</guid><pubDate>${at}</pubDate></item>`,
            );
            return new Response(`<rss version="2.0"><channel><title>Paper</title>${items.join('')}</channel></rss>`);
        });
    }

    async function links(): Promise<[id: string, link: string][]> {
        const rows = await orm(env.DB).select().from(schema.item).orderBy(schema.item.id).all();
        return rows.map(({ id, link }) => [id, link]);
    }

    beforeEach(async () => {
        await stored({
            ...NEW,
            feedEtag: '"1"',
            feedLastModified: 'x',
            feedParser: 2,
            feedCollectedAt: '2026-12-01T13:00:00.000Z' as Moment,
        });
        await addFollows('grace', { sourceId: 1, priority: 'favorite' });
        const at = '2026-12-01T13:00:00.000Z' as Moment;
        await orm(env.DB)
            .insert(schema.sourceRetry)
            .values({ sourceId: 1, subject: 'feed', askedAt: at, nextAt: at, error: 'HTTP 404', failingSince: at });
        await orm(env.DB)
            .insert(schema.item)
            .values(
                [
                    { id: 'aaaaaaaaa1', title: 'Boats', link: 'https://paper.example/boats' },
                    { id: 'aaaaaaaaa2', title: 'Tea', link: 'https://paper.example/tea' },
                    { id: 'aaaaaaaaa3', title: 'Trains', link: 'https://paper.example/trains' },
                ].map((item) => ({ ...item, sourceId: 1, publishedOn: '2026-12-07' as Day })),
            );
        await orm(env.DB)
            .insert(schema.itemGuid)
            .values([
                { sourceId: 1, guid: 'boats', itemId: 'aaaaaaaaa1' },
                { sourceId: 1, guid: 'tea', itemId: 'aaaaaaaaa2' },
                { sourceId: 1, guid: 'trains', itemId: 'aaaaaaaaa3' },
            ]);
    });

    it('keeps who follows it, what it is to them and its stories, and has the next check ask for it whole', async () => {
        feedOf(['Boats', 'https://paper.example/boats'], ['Tea', 'https://paper.example/tea']);

        await expect(done('PUT', '/1/address', { feedUrl: MOVED, why: 'It said so.' })).resolves.toMatchObject({
            id: 1,
            feedUrl: MOVED,
            active: true,
        });

        await expect(orm(env.DB).select().from(schema.source).all()).resolves.toMatchObject([
            { id: 1, feedUrl: MOVED, feedEtag: null, feedLastModified: null, feedParser: null },
        ]);
        await expect(orm(env.DB).select().from(schema.follow).all()).resolves.toMatchObject([
            { username: 'ada', active: true, priority: 'normal' },
            { username: 'grace', active: true, priority: 'favorite' },
        ]);
        await expect(orm(env.DB).select().from(schema.sourceRetry).all()).resolves.toStrictEqual([]);
        await expect(changes()).resolves.toMatchObject([
            { operation: 'source.move', before: { feedUrl: FEED }, after: { feedUrl: MOVED }, why: 'It said so.' },
        ]);
    });

    it('gives its stories the links they have there, so that none comes in again', async () => {
        const stories: Parameters<typeof feedOf> = [
            // Told in a time zone where it is a day later, under another headline.
            ['Big boats', 'https://cast.example/1', 'boats', 'Tue, 08 Dec 2026 01:00:00 +1200'],
            ['Tea', 'https://cast.example/2', 'tea'],
            // Another of a title it has had, and one that is new.
            ['Trains', 'https://cast.example/3', 'trains-2'],
            ['Kilns', 'https://cast.example/4', 'kilns'],
        ];
        feedOf(...stories);

        await done('PUT', '/1/address', { feedUrl: MOVED });

        const now = [
            ['aaaaaaaaa1', 'https://cast.example/1'],
            ['aaaaaaaaa2', 'https://cast.example/2'],
            ['aaaaaaaaa3', 'https://paper.example/trains'],
        ];
        await expect(links()).resolves.toStrictEqual(now);

        const brought = stories.map(([title, link]) => ({
            guid: null,
            title,
            link,
            summary: '',
            publishedOn: '2026-12-07' as Day,
            imageUrl: null,
        }));
        await expect(storeItems(orm(env.DB), 1, brought)).resolves.toBe(2);
        // Another source that carries one of them is seen to, though its id is of the link it had.
        await stored({ ...NEW, name: 'Digest', feedUrl: 'https://digest.example/feed' });
        await expect(storeItems(orm(env.DB), 2, brought.slice(0, 1))).resolves.toBe(0);
        await expect(orm(env.DB).select().from(schema.itemAlsoIn).all()).resolves.toMatchObject([
            { itemId: 'aaaaaaaaa1', sourceId: 2 },
        ]);
    });

    it('knows a source by the Shorts it once brought, which are no longer collected', async () => {
        const short = 'https://www.youtube.com/shorts/aaaaaaaaaaa';
        await orm(env.DB).delete(schema.item);
        await orm(env.DB)
            .insert(schema.item)
            .values({ id: 'aaaaaaaaa1', sourceId: 1, title: 'Boats', link: short, publishedOn: '2026-12-07' as Day });
        feedOf(['Boats', short], ['Tea', 'https://www.youtube.com/watch?v=bbbbbbbbbbb']);

        await expect(done('PUT', '/1/address', { feedUrl: MOVED })).resolves.toMatchObject({ feedUrl: MOVED });
    });

    it.for([
        {
            name: 'with none of its stories',
            stories: [['Kilns', 'https://cast.example/1']],
            says: 'does not have the stories',
        },
        {
            name: 'with one story of several',
            stories: [['Tea', 'https://cast.example/1', 'tea']],
            says: 'does not have the stories',
        },
        {
            name: 'with its guids on other stories',
            stories: [
                ['Kilns', 'https://cast.example/1', 'tea', 'Mon, 07 Dec 2020 09:00:00 GMT'],
                ['Looms', 'https://cast.example/2', 'boats', 'Mon, 07 Dec 2020 09:00:00 GMT'],
            ],
            says: 'does not have the stories',
        },
    ] as { name: string; stories: Parameters<typeof feedOf>; says: string }[])(
        'refuses a feed $name, and changes nothing',
        async ({ stories, says }) => {
            feedOf(...stories);
            const before = await links();

            await expect(refusal('PUT', '/1/address', { feedUrl: MOVED })).resolves.toStrictEqual([
                409,
                expect.stringContaining(says),
            ]);

            await expect(sources()).resolves.toMatchObject([{ feedUrl: FEED }]);
            await expect(links()).resolves.toStrictEqual(before);
            await expect(changes()).resolves.toStrictEqual([]);
        },
    );

    it('refuses a private address, one that is another source, and what is no feed', async () => {
        await stored({ ...NEW, name: 'Digest', feedUrl: 'https://digest.example/feed' });
        world();

        const refusals = [];
        for (const feedUrl of [`${MOVED}?token=hunter2`, 'https://digest.example/feed', MOVED]) {
            refusals.push(await refusal('PUT', '/1/address', { feedUrl }));
        }

        expect(refusals).toStrictEqual([
            [400, expect.stringContaining('looks private')],
            [409, expect.stringContaining('already a source at that address: Digest (followed)')],
            [400, expect.stringContaining('did not answer with a feed')],
        ]);
        expect(vi.mocked(fetch).mock.calls).toHaveLength(1);
        await expect(changes()).resolves.toStrictEqual([]);
    });
});
