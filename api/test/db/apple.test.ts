import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { lookUpAppleLinks } from '../../src/pipeline/apple';

const NOW = new Date('2001-07-01T12:00:00Z');
const AGENT = 'NewsReader/1.0 (a personal feed reader; +https://news.deanmoses.com)';
const SHOW = 'https://podcasts.apple.com/us/podcast/a-show/id1000000001';
const LOOKUP = 'https://itunes.apple.com/lookup?id=1000000001&entity=podcastEpisode&limit=200';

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
        return request.url === LOOKUP
            ? Response.json({ resultCount: results.length, results }, { status })
            : new Response('', { status: 404 });
    });
    return asked;
}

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
            { id: 2, name: 'Other show', feedUrl: 'https://other.example/feed', kind: 'listen' },
        ]);
    const item = (id: string, sourceId: number, title: string, link: string, seenAt = '2001-06-30T13:00:00.000Z') => ({
        id,
        sourceId,
        title,
        link,
        publishedOn: '2001-06-30',
        createdAt: seenAt,
        updatedAt: seenAt,
    });
    await orm(env.DB)
        .insert(schema.item)
        .values([
            item('aaaaaaaaa1', 1, 'Canals', 'https://show.example/canals'),
            item('aaaaaaaaa2', 1, 'Episode 2', 'https://cdn.example/2.mp3'),
            item('aaaaaaaaa3', 1, 'Not out yet on Apple', 'https://show.example/tunnels'),
            item('aaaaaaaaa4', 1, 'Old canals', 'https://show.example/old', '2000-01-01T13:00:00.000Z'),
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

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW)).resolves.toStrictEqual({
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

    it('asks again next run for what Apple did not list, and not for what it did', async () => {
        apple([{ title: 'Canals', id: 11 }]);
        await lookUpAppleLinks(orm(env.DB), AGENT, NOW);
        const asked = apple([
            { title: 'Canals', id: 99 },
            { title: 'Not out yet on Apple', id: 14 },
        ]);

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW)).resolves.toStrictEqual({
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

    it('leaves everything for the next run when Apple does not answer, and names the show', async () => {
        apple([{ title: 'Canals', id: 11 }], 503);

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW)).resolves.toStrictEqual({
            podcastsAsked: 1,
            appleLinksFound: 0,
            appleFailed: [{ source: 'Show', error: 'HTTP 503' }],
        });
        await expect(appleLinks()).resolves.toMatchObject({ aaaaaaaaa1: null, aaaaaaaaa2: null });
    });

    it('names a show Apple lists no episodes for, as when its id is wrong', async () => {
        apple([]);

        await expect(lookUpAppleLinks(orm(env.DB), AGENT, NOW)).resolves.toMatchObject({
            appleFailed: [{ source: 'Show', error: 'Apple lists no episodes for id 1000000001' }],
        });
    });
});
