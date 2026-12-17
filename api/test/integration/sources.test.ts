import { type Moment, SETTINGS, SETTINGS_CHANGES, type SettingsChange, SOURCE, type Source } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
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

    it('gives a new feed of a name the priority the name has', async () => {
        world('https://paper.example/science');
        await stored(NEW);
        await done('PUT', '/1/priority', { priority: 'favorite' });

        const added = await done('POST', '', { ...NEW, feedUrl: 'https://paper.example/science' }, 201);

        expect(added).toMatchObject({ priority: 'favorite' });
    });

    it.for([
        { name: 'a feed the user has', body: NEW, status: 409 },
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
            body: { ...NEW, feedUrl: 'https://other.example/feed', applePodcastsId: 7 },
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
            { name: 'Paper', feedUrl: 'https://paper.example/science', kind: 'read', cadence: 'weekly' },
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
        await done('DELETE', '/1/inactive');

        await expect(changes()).resolves.toStrictEqual([]);
    });

    it('has no operation that changes its address', async () => {
        const response = await send('PUT', '/1/feed-url', { feedUrl: 'https://paper.example/rss' });

        expect(response.status).toBe(404);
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
        await expect(done('DELETE', '/1/inactive', { why: 'It is back.' })).resolves.toMatchObject({
            active: true,
            inactiveReason: null,
        });

        await expect(changes()).resolves.toMatchObject([
            { operation: 'source.turn_on', why: 'It is back.' },
            { operation: 'source.turn_off', why: 'Stopped publishing.' },
            { operation: 'source.turn_off', why: 'Went quiet.', before: { active: true }, after: { active: false } },
        ]);
    });

    it('sets a priority on every feed of the name, and clears it from them all', async () => {
        await done('PUT', '/1/priority', { priority: 'always shown' });

        const set = await sources();
        expect(set.map(({ priority }) => priority)).toStrictEqual(['always shown', 'normal', 'always shown']);
        await expect(changes()).resolves.toMatchObject([
            { operation: 'source.set_priority', subjectId: 3 },
            { operation: 'source.set_priority', subjectId: 1 },
        ]);

        await expect(done('DELETE', '/3/priority')).resolves.toMatchObject({ priority: 'normal' });
        const cleared = await sources();
        expect(cleared.map(({ priority }) => priority)).toStrictEqual(['normal', 'normal', 'normal']);
    });

    it('refuses a priority of normal, which is what clearing one is for', async () => {
        await expect(refusal('PUT', '/1/priority', { priority: 'normal' })).resolves.toStrictEqual([
            400,
            expect.any(String),
        ]);
    });

    it('keeps the priority its user gave it when it is renamed, whatever other feeds of the name have', async () => {
        await done('PUT', '/1/priority', { priority: 'favorite' });

        await expect(done('PUT', '/2/name', { name: 'Paper' })).resolves.toMatchObject({ priority: 'normal' });
        await expect(done('PUT', '/1/name', { name: 'Gazette' })).resolves.toMatchObject({ priority: 'favorite' });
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
