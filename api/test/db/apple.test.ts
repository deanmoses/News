import { env } from 'cloudflare:workers';
import type { Day, Moment } from '@news/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { lookUpAppleLinks } from '../../src/pipeline/apple';
import { interrupted } from '../collide';
import { addFollows } from '../helpers';

const NOW = new Date('2001-07-01T12:00:00Z');
const AGENT = 'NewsReader/1.0 (a personal feed reader; +https://news.deanmoses.com)';
const SHOW = 'https://podcasts.apple.com/us/podcast/a-show/id1000000001';
const LOOKUP = 'https://itunes.apple.com/lookup?id=1000000001&entity=podcastEpisode&limit=141';

/** Apple's answer for the show, listing these episodes, and the requests made of it. */
function apple(episodes: readonly { title: string; id: number; audio?: string }[], status = 200) {
    const asked: Request[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const request = new Request(input, init);
        asked.push(request);
        const results = episodes.map(({ title, id, audio }) => ({
            kind: 'podcast-episode',
            trackName: title,
            trackViewUrl: `${SHOW}?i=${String(id)}&uo=4`,
            episodeUrl: audio,
        }));
        return request.url.startsWith(ANY_LOOKUP)
            ? Response.json({ resultCount: results.length, results }, { status })
            : new Response('', { status: 404 });
    });
    return asked;
}

/** The address of a lookup at any time, but for how many episodes it asks for. */
const ANY_LOOKUP = LOOKUP.slice(0, LOOKUP.lastIndexOf('=') + 1);
/** When what was asked at NOW is asked again, at the next hourly run. */
const SOON = new Date(NOW.getTime() + 30 * 60_000);
const TOMORROW = new Date(NOW.getTime() + 24 * 60 * 60_000);

async function seed(): Promise<void> {
    await orm(env.DB)
        .insert(schema.source)
        .values([
            {
                id: 1,
                name: 'Show',
                feedUrl: 'https://show.example/feed',
                kind: 'listen',
                applePodcastsId: 1_000_000_001,
            },
            // No longer collected, so it is not looked for in Apple Podcasts.
            { id: 2, name: 'Other show', feedUrl: 'https://other.example/feed', kind: 'listen' },
        ]);
    await addFollows('ada', { sourceId: 1 }, { sourceId: 2, active: false });
    const item = (
        id: string,
        sourceId: number,
        title: string,
        link: string,
        seenAt = '2001-06-30T13:00:00.000Z' as Moment,
    ) => ({
        id,
        sourceId,
        title,
        link,
        publishedOn: '2001-06-30' as Day,
        createdAt: seenAt,
        updatedAt: seenAt,
    });
    await orm(env.DB)
        .insert(schema.item)
        .values([
            item('aaaaaaaaa1', 1, 'Canals', 'https://show.example/canals'),
            item('aaaaaaaaa2', 1, 'Episode 2', 'https://cdn.example/2.mp3'),
            item('aaaaaaaaa3', 1, 'Not out yet on Apple', 'https://show.example/tunnels'),
            item('aaaaaaaaa4', 1, 'Old canals', 'https://show.example/old', '2000-01-01T13:00:00.000Z' as Moment),
            item('aaaaaaaaa5', 2, 'Canals', 'https://other.example/canals'),
        ]);
}

async function appleLinks(): Promise<Record<string, string | null>> {
    const rows = await orm(env.DB)
        .select({ id: schema.item.id, appleLink: schema.item.appleLink })
        .from(schema.item)
        .all();
    return Object.fromEntries(rows.map(({ id, appleLink }) => [id, appleLink]));
}

describe(lookUpAppleLinks, () => {
    beforeEach(seed);

    it("links each young episode Apple lists, by title or audio file, asking once for the show under the pipeline's name", async () => {
        const asked = apple([
            { title: 'Canals', id: 11 },
            { title: 'Bridges', id: 12, audio: 'https://cdn.example/2.mp3' },
            { title: 'Old canals', id: 13 },
        ]);

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW, null, 0)).resolves.toStrictEqual({
            appleIdsFound: 0,
            podcastsAsked: 1,
            appleLinksFound: 2,
            appleFailed: [],
        });
        expect(asked.map((request) => [request.url, request.headers.get('User-Agent')])).toStrictEqual([
            [LOOKUP, AGENT],
        ]);
        await expect(appleLinks()).resolves.toStrictEqual({
            aaaaaaaaa1: `${SHOW}?i=11`,
            aaaaaaaaa2: `${SHOW}?i=12`,
            aaaaaaaaa3: null,
            aaaaaaaaa4: null,
            aaaaaaaaa5: null,
        });
    });

    it('asks again within the hour for what Apple did not list, not before, and not for what it did', async () => {
        apple([{ title: 'Canals', id: 11 }]);
        await lookUpAppleLinks(orm(env.DB), AGENT, NOW, null, 0);
        const none = apple([]);
        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW, null, 0)).resolves.toMatchObject({ podcastsAsked: 0 });
        expect(none).toStrictEqual([]);
        const asked = apple([
            { title: 'Canals', id: 99 },
            { title: 'Not out yet on Apple', id: 14 },
        ]);

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, SOON, null, 0)).resolves.toStrictEqual({
            appleIdsFound: 0,
            podcastsAsked: 1,
            appleLinksFound: 1,
            appleFailed: [],
        });
        expect(asked).toHaveLength(1);
        await expect(appleLinks()).resolves.toMatchObject({
            aaaaaaaaa1: `${SHOW}?i=11`,
            aaaaaaaaa3: `${SHOW}?i=14`,
        });
    });

    it('words each lookup unlike those of the day before, whose answers Apple keeps', async () => {
        const asked = apple([{ title: 'Something else', id: 11 }]);
        // Every half hour for a day, as an episode is looked for while it is new.
        const times = Array.from({ length: 49 }, (_unused, index) => new Date(NOW.getTime() + index * 30 * 60_000));

        for (const now of times) {
            await lookUpAppleLinks(orm(env.DB), AGENT, now, null, 0);
        }

        expect(asked).toHaveLength(times.length);
        expect(new Set(asked.map(({ url }) => url)).size).toBe(times.length);
    });

    it('looks for an episode that is two days old once a day, and at once when the show has a new one', async () => {
        const asked = apple([{ title: 'Something else', id: 11 }]);
        const later = new Date('2001-07-04T12:00:00Z');
        const soon = new Date('2001-07-04T12:30:00Z');

        await lookUpAppleLinks(orm(env.DB), AGENT, later, null, 0);
        await lookUpAppleLinks(orm(env.DB), AGENT, soon, null, 0);
        expect(asked).toHaveLength(1);

        const createdAt = '2001-07-04T12:20:00.000Z' as Moment;
        const fresh = { id: 'aaaaaaaaa6', sourceId: 1, title: 'New', link: 'https://show.example/new' };
        await orm(env.DB)
            .insert(schema.item)
            .values({ ...fresh, publishedOn: '2001-07-04' as Day, createdAt, updatedAt: createdAt });
        await lookUpAppleLinks(orm(env.DB), AGENT, soon, null, 0);
        expect(asked).toHaveLength(2);
    });

    it('leaves everything for the next run when Apple does not answer, and names the show', async () => {
        apple([{ title: 'Canals', id: 11 }], 503);

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW, null, 0)).resolves.toStrictEqual({
            appleIdsFound: 0,
            podcastsAsked: 1,
            appleLinksFound: 0,
            appleFailed: [{ source: 'Show', error: 'HTTP 503' }],
        });
        await expect(appleLinks()).resolves.toMatchObject({ aaaaaaaaa1: null, aaaaaaaaa2: null });
    });

    it('names a show Apple lists no episodes for, as when its id is wrong', async () => {
        apple([]);

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW, null, 0)).resolves.toMatchObject({
            appleFailed: [{ source: 'Show', error: 'Apple lists no episodes for id 1000000001' }],
        });
    });
});

const SEARCH = 'https://itunes.apple.com/search?term=New+show&entity=podcast&limit=3';
const NEW_SHOW = 'https://podcasts.apple.com/us/podcast/new-show/id2000000002';

/** Apple's search answering these shows for the new podcast, each listing these titles, and the addresses asked. */
function directory(shows: Readonly<Record<number, readonly string[]>>, searchStatus = 200) {
    const asked: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = new URL(new Request(input, init).url);
        asked.push(url.href);
        if (url.href === SEARCH) {
            const results = Object.keys(shows).map((id) => ({ kind: 'podcast', collectionId: Number(id) }));
            return Response.json({ resultCount: results.length, results }, { status: searchStatus });
        }
        const id = url.searchParams.get('id') ?? '';
        const results = (shows[Number(id)] ?? []).map((title, index) => ({
            kind: 'podcast-episode',
            trackName: title,
            trackViewUrl: `https://podcasts.apple.com/us/podcast/new-show/id${id}?i=${String(index + 1)}&uo=4`,
        }));
        return Response.json({ resultCount: results.length, results });
    });
    return asked;
}

function lookup(id: number): string {
    return `https://itunes.apple.com/lookup?id=${String(id)}&entity=podcastEpisode&limit=141`;
}

async function appleIds(): Promise<Record<string, number | null>> {
    const rows = await orm(env.DB)
        .select({ name: schema.source.name, appleId: schema.source.applePodcastsId })
        .from(schema.source)
        .all();
    return Object.fromEntries(rows.map(({ name, appleId }) => [name, appleId]));
}

describe('finding a podcast in Apple Podcasts', () => {
    beforeEach(async () => {
        const seenAt = '2001-06-30T13:00:00.000Z' as Moment;
        await orm(env.DB)
            .insert(schema.source)
            .values([
                { id: 3, name: 'New show', feedUrl: 'https://new.example/feed', kind: 'listen' },
                // Neither is looked for: one has no episodes yet, the other is not a podcast.
                { id: 4, name: 'Empty show', feedUrl: 'https://empty.example/feed', kind: 'listen' },
                { id: 5, name: 'magazine', feedUrl: 'https://magazine.example/feed', kind: 'read' },
            ]);
        await addFollows('ada', { sourceId: 3 }, { sourceId: 4 }, { sourceId: 5 });
        await orm(env.DB)
            .insert(schema.item)
            .values(
                ['Locks', 'Weirs', 'Aqueducts'].map((title, index) => ({
                    id: `bbbbbbbbb${String(index + 1)}`,
                    sourceId: 3,
                    title,
                    link: `https://new.example/${title}`,
                    publishedOn: `2001-06-${String(28 + index)}` as Day,
                    createdAt: seenAt,
                    updatedAt: seenAt,
                })),
            );
        await orm(env.DB)
            .insert(schema.item)
            .values({
                id: 'ccccccccc1',
                sourceId: 5,
                title: 'Locks',
                link: 'https://magazine.example/locks',
                publishedOn: '2001-06-30' as Day,
                createdAt: seenAt,
                updatedAt: seenAt,
            });
    });

    it('gives a podcast the id of the show that lists its episodes, and links them in the same run', async () => {
        const asked = directory({
            2_000_000_001: ['Locks of hair', 'Something else'],
            2_000_000_002: ['Aqueducts', 'Weirs', 'Earlier'],
        });

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW, null, 0)).resolves.toStrictEqual({
            appleIdsFound: 1,
            podcastsAsked: 1,
            appleLinksFound: 2,
            appleFailed: [],
        });
        // The show's episodes are asked for once, though they both find the show and link its episodes.
        expect(asked).toStrictEqual([SEARCH, lookup(2_000_000_001), lookup(2_000_000_002)]);
        await expect(appleIds()).resolves.toStrictEqual({
            'New show': 2_000_000_002,
            'Empty show': null,
            magazine: null,
        });
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            {
                username: null,
                via: 'pipeline',
                operation: 'source.set_apple_podcasts_id',
                subject: 'source',
                before: expect.stringContaining('"applePodcastsId":null'),
                after: expect.stringContaining('"applePodcastsId":2000000002'),
            },
        ]);
        await expect(appleLinks()).resolves.toStrictEqual({
            bbbbbbbbb1: null,
            bbbbbbbbb2: `${NEW_SHOW}?i=2`,
            bbbbbbbbb3: `${NEW_SHOW}?i=1`,
            ccccccccc1: null,
        });
    });

    it('takes the first of shows that list the same episodes, which are one show listed twice', async () => {
        directory({
            2_000_000_002: ['Aqueducts', 'Weirs', 'Locks'],
            2_000_000_003: ['Aqueducts', 'Weirs', 'Locks'],
        });

        await lookUpAppleLinks(orm(env.DB), AGENT, NOW, null, 0);

        await expect(appleIds()).resolves.toMatchObject({ 'New show': 2_000_000_002 });
    });

    it('names a podcast no show lists two episodes of, and asks again the next day', async () => {
        directory({ 2_000_000_001: ['Locks', 'Something else'] });
        const error = 'No show Apple finds by this name lists its latest episodes';

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW, null, 0)).resolves.toStrictEqual({
            appleIdsFound: 0,
            podcastsAsked: 1,
            appleLinksFound: 0,
            appleFailed: [{ source: 'New show', error }],
        });
        await expect(appleIds()).resolves.toMatchObject({ 'New show': null });

        const asked = directory({ 2_000_000_002: ['Locks', 'Weirs'] });
        await lookUpAppleLinks(orm(env.DB), AGENT, SOON, null, 0);
        expect(asked).toStrictEqual([]);
        await lookUpAppleLinks(orm(env.DB), AGENT, TOMORROW, null, 0);

        expect(asked).toStrictEqual([SEARCH, expect.stringContaining('lookup?id=2000000002')]);
        await expect(appleIds()).resolves.toMatchObject({ 'New show': 2_000_000_002 });
    });

    it('names a podcast when the search does not answer', async () => {
        directory({}, 403);

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW, null, 0)).resolves.toMatchObject({
            appleIdsFound: 0,
            appleFailed: [{ source: 'New show', error: 'HTTP 403' }],
        });
    });

    it('leaves alone an id that is set', async () => {
        await orm(env.DB).update(schema.source).set({ applePodcastsId: 2_000_000_009 }).where(eq(schema.source.id, 3));
        const asked = directory({ 2_000_000_009: ['Locks'] });

        await lookUpAppleLinks(orm(env.DB), AGENT, NOW, null, 0);

        expect(asked).toStrictEqual([lookup(2_000_000_009)]);
        await expect(appleIds()).resolves.toMatchObject({ 'New show': 2_000_000_009 });
    });

    it.for([
        {
            name: 'lets an id set by hand while Apple was asked stand',
            meanwhile: { applePodcastsId: 2_000_000_009 },
            appleId: 2_000_000_009,
        },
        {
            name: 'gives no id to what stopped being a podcast while Apple was asked',
            meanwhile: { kind: 'read' } as const,
            appleId: null,
        },
    ])('$name', async ({ meanwhile, appleId }) => {
        directory({ 2_000_000_002: ['Aqueducts', 'Weirs'] });
        const DB = interrupted(async () =>
            orm(env.DB).batch([
                orm(env.DB).update(schema.source).set(meanwhile).where(eq(schema.source.id, 3)),
                orm(env.DB)
                    .insert(schema.settingsChange)
                    .values({ username: 'ada', via: 'session', operation: 'a change', subject: 'source' }),
            ]),
        );

        await expect(lookUpAppleLinks(orm(DB), AGENT, NOW, null, 0)).resolves.toMatchObject({ appleIdsFound: 0 });

        await expect(appleIds()).resolves.toMatchObject({ 'New show': appleId });
        await expect(orm(env.DB).select().from(schema.settingsChange).all()).resolves.toMatchObject([
            { via: 'session' },
        ]);
    });
});
