import type { Day, Moment } from '@news/shared';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { collect, picture, runPipeline } from '../../src/pipeline/run';
import type { FeedItem } from '../../src/pipeline/feed';
import { itemId, storeItems } from '../../src/pipeline/store';
import { addFollows, addUser } from '../helpers';
import { contentOf, isGrouping, judgment, message, modelClient, silence } from '../model';
import { rss } from '../rss';

const NOW = new Date('2001-07-01T12:00:00Z');
/** When a feed that answered at NOW may be asked again. */
const LATER = new Date('2001-07-01T13:00:00Z');
const LATER_STILL = new Date('2001-07-01T14:00:00Z');
const AGENT = 'NewsReader/1.0 (a personal feed reader; +https://news.deanmoses.com)';
const PNG = new Uint8Array([137, 80, 78, 71]);

/** The paper's feed of these pieces, all of one day. */
function paper(items: readonly { path: string; title: string; image?: string }[]): string {
    return rss(
        'Paper',
        items.map(({ path, title, image }) => ({
            title,
            link: `https://paper.example/${path}`,
            at: 'Fri, 15 Jun 2001 10:00:00 GMT',
            rest: `<description>About ${title}.</description>${image === undefined ? '' : `<enclosure url="${image}" type="image/jpeg"/>`}`,
        })),
    );
}

/** Answers each request from `pages` by address, a 404 for any other, and records what was asked. */
function site(pages: Record<string, { body: string | Uint8Array; type: string }>) {
    const asked: Request[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const request = new Request(input, init);
        asked.push(request);
        const page = pages[request.url];
        return page === undefined
            ? new Response('', { status: 404 })
            : new Response(page.body, { headers: { 'Content-Type': page.type } });
    });
    return asked;
}

/**
 * A model that gives each item the score `scores` has for its headline, and records each request. Asked which items
 * repeat one another, it says the ones whose headlines `repeats` lists do.
 */
function model(scores: Record<string, number>, repeats: readonly string[] = []) {
    return modelClient((body) => {
        const content = contentOf(body);
        const listings = [...content.matchAll(/^id: (?<id>.+)\n(?:.+\n)*?headline: (?<title>.+)$/gmv)];
        if (isGrouping(content)) {
            const ids = listings
                .filter(({ groups }) => repeats.includes(groups?.['title'] ?? ''))
                .map((found) => found.groups?.['id']);
            return message({ groups: ids.length > 1 ? [{ story: 'One story', ids }] : [] }, { input: 300, output: 10 });
        }
        return message(judgment({ score: scores[listings[0]?.groups?.['title'] ?? ''] ?? 0 }));
    });
}

const FEED = { name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read' } as const;

async function seed(): Promise<void> {
    const database = orm(env.DB);
    await database.insert(schema.source).values([
        { id: 1, ...FEED },
        { id: 2, name: 'Paper', feedUrl: 'https://paper.example/science/feed', kind: 'read' },
        { id: 3, name: 'Gone', feedUrl: 'https://gone.example/feed', kind: 'read' },
    ]);
    await addFollows(
        'ada',
        { sourceId: 1, priority: 'favorite' },
        { sourceId: 2, priority: 'favorite' },
        { sourceId: 3, active: false },
    );
    await database.insert(schema.userLike).values([
        {
            username: 'ada',
            name: 'Canals',
            description: 'Any canal.',
            position: 1,
            endsOn: '2001-08-01' as Day,
        },
        { username: 'ada', name: 'Bridges', description: 'How they stand.', position: 0 },
    ]);
    await database
        .insert(schema.userDislike)
        .values({ username: 'ada', name: 'Sport', description: 'All of it.', position: 0 });
    await database.insert(schema.preferencesVersion).values([
        { username: 'ada', id: 1, note: 'first', snapshot: '{}' },
        { username: 'ada', id: 2, note: 'second', snapshot: '{}' },
    ]);
}

describe(storeItems, () => {
    beforeEach(seed);

    it('stores only what is new, and leaves an item another source brought as it was', async () => {
        const database = orm(env.DB);
        const items = Array.from({ length: 12 }, (_unused, index) => ({
            guid: null,
            title: `Piece ${String(index)}`,
            link: `https://paper.example/${String(index)}`,
            summary: '',
            publishedOn: '2001-06-15' as Day,
            imageUrl: null,
            authors: [],
            categories: [],
            durationSeconds: null,
        }));

        await expect(storeItems(database, 1, items.slice(0, 11))).resolves.toBe(11);
        await expect(
            storeItems(
                database,
                2,
                items.map((item) => ({ ...item, title: 'Changed' })),
            ),
        ).resolves.toBe(1);

        const stored = await database.select().from(schema.item).all();
        expect(stored.filter((row) => row.sourceId === 1 && row.title !== 'Changed')).toHaveLength(11);
        expect(stored.filter((row) => row.sourceId === 2)).toMatchObject([
            { id: await itemId('https://paper.example/11'), title: 'Changed', imageLookedUp: false },
        ]);
    });

    it('records each other feed that carries an item, once, and never the one it is stored under', async () => {
        const database = orm(env.DB);
        const piece = (path: string) => ({
            guid: null,
            title: path,
            link: `https://paper.example/${path}`,
            summary: '',
            publishedOn: '2001-06-15' as Day,
            imageUrl: null,
            authors: [],
            categories: [],
            durationSeconds: null,
        });

        await storeItems(database, 1, [piece('shared'), piece('first-only')]);
        await storeItems(database, 2, [piece('shared'), piece('second-only')]);
        await storeItems(database, 3, [piece('shared')]);
        // Each feed read again, as on the next day.
        await storeItems(database, 1, [piece('shared'), piece('first-only')]);
        await storeItems(database, 2, [piece('shared'), piece('second-only')]);

        const shared = await itemId('https://paper.example/shared');
        const { itemId: id, sourceId } = schema.itemAlsoIn;
        await expect(
            database.select({ id, sourceId }).from(schema.itemAlsoIn).orderBy(sourceId).all(),
        ).resolves.toStrictEqual([
            { id: shared, sourceId: 2 },
            { id: shared, sourceId: 3 },
        ]);
        await expect(
            database.select({ sourceId: schema.item.sourceId }).from(schema.item).where(eq(schema.item.id, shared)),
        ).resolves.toStrictEqual([{ sourceId: 1 }]);
    });

    const CANAL: FeedItem = {
        guid: 'story-1',
        title: 'A canal',
        link: 'https://paper.example/canal',
        summary: '',
        publishedOn: '2001-06-15' as Day,
        imageUrl: null,
        authors: [],
        categories: [],
        durationSeconds: null,
    };
    const MOVED = { ...CANAL, link: 'https://paper.example/2001/canal' };

    async function links(): Promise<[sourceId: number, link: string][]> {
        const rows = await orm(env.DB)
            .select()
            .from(schema.item)
            .orderBy(schema.item.createdAt, schema.item.link)
            .all();
        return rows.map(({ sourceId, link }) => [sourceId, link]);
    }

    it('knows an item by its guid when its link has changed, and gives it the new one', async () => {
        const database = orm(env.DB);
        await storeItems(database, 1, [CANAL]);

        await expect(storeItems(database, 1, [MOVED])).resolves.toBe(0);

        await expect(database.select().from(schema.item).all()).resolves.toMatchObject([
            { id: await itemId(CANAL.link), link: MOVED.link },
        ]);
    });

    it('learns the guid of an item that was stored without one', async () => {
        const database = orm(env.DB);
        await storeItems(database, 1, [{ ...CANAL, guid: null }]);
        await storeItems(database, 1, [CANAL]);

        await expect(storeItems(database, 1, [MOVED])).resolves.toBe(0);
        await expect(links()).resolves.toStrictEqual([[1, MOVED.link]]);
    });

    it('takes a guid to mean something only in its own feed', async () => {
        const database = orm(env.DB);
        await storeItems(database, 1, [CANAL]);

        await expect(storeItems(database, 2, [MOVED])).resolves.toBe(1);
    });

    it('knows an item by what each feed that carries it calls it, and leaves it the link of the first', async () => {
        const database = orm(env.DB);
        await storeItems(database, 1, [CANAL]);
        await storeItems(database, 2, [{ ...CANAL, guid: 'other-1' }]);

        await expect(storeItems(database, 2, [{ ...MOVED, guid: 'other-1' }])).resolves.toBe(0);

        await expect(links()).resolves.toStrictEqual([[1, CANAL.link]]);
        await expect(database.select().from(schema.itemAlsoIn).all()).resolves.toMatchObject([{ sourceId: 2 }]);
    });

    it.for([
        { name: 'a headline', now: { title: 'A longer canal' }, isNew: false },
        { name: 'a day', now: { publishedOn: '2001-06-20' as Day }, isNew: false },
        {
            name: 'both, as one that gives old guids to new stories',
            now: { title: 'A bridge', publishedOn: '2001-06-20' as Day },
            isNew: true,
        },
    ])('tells by the rest when a link has changed and so has $name', async ({ now, isNew }) => {
        const database = orm(env.DB);
        await storeItems(database, 1, [CANAL]);

        await expect(storeItems(database, 1, [{ ...MOVED, ...now }])).resolves.toBe(isNew ? 1 : 0);
        // The guid is now the newer one's.
        await expect(storeItems(database, 1, [{ ...MOVED, ...now, link: 'https://paper.example/3' }])).resolves.toBe(0);
        await expect(links()).resolves.toHaveLength(isNew ? 2 : 1);
    });

    it('leaves a link with the item that has it, whatever the guid says', async () => {
        const database = orm(env.DB);
        await storeItems(database, 1, [CANAL, { ...MOVED, guid: 'story-2', title: 'A lock' }]);

        await expect(storeItems(database, 1, [MOVED])).resolves.toBe(0);

        await expect(database.select().from(schema.item).orderBy(schema.item.link).all()).resolves.toMatchObject([
            { id: await itemId(MOVED.link), link: MOVED.link },
            { id: await itemId(CANAL.link), link: CANAL.link },
        ]);
    });
});

describe('a story whose feed has other words for it now', () => {
    beforeEach(seed);

    const CANAL: FeedItem = {
        guid: 'story-1',
        title: 'A canal',
        link: 'https://paper.example/canal',
        summary: 'It opens.',
        publishedOn: '2001-06-15' as Day,
        imageUrl: null,
        authors: [],
        categories: [],
        durationSeconds: null,
    };

    async function words(): Promise<{ title: string; summary: string }[]> {
        const { title, summary } = schema.item;
        return orm(env.DB).select({ title, summary }).from(schema.item).orderBy(title).all();
    }

    it.for([
        { name: 'a headline', now: { title: 'A lock' }, expected: { title: 'A lock', summary: 'It opens.' } },
        { name: 'a summary', now: { summary: 'It shut.' }, expected: { title: 'A canal', summary: 'It shut.' } },
        { name: 'no summary', now: { summary: '' }, expected: { title: 'A canal', summary: 'It opens.' } },
        {
            name: 'a headline and a link',
            now: { title: 'A lock', link: 'https://paper.example/lock' },
            expected: { title: 'A lock', summary: 'It opens.' },
        },
    ])('takes $name, and stores nothing', async ({ now, expected }) => {
        const database = orm(env.DB);
        await storeItems(database, 1, [CANAL]);

        await expect(storeItems(database, 1, [{ ...CANAL, ...now }])).resolves.toBe(0);

        await expect(words()).resolves.toStrictEqual([expected]);
    });

    it('is given its authors, categories and length when it is stored, and what its feed has for them later', async () => {
        const database = orm(env.DB);
        const { authors, categories, durationSeconds } = schema.item;
        const rest = async () => database.select({ authors, categories, durationSeconds }).from(schema.item).all();
        const first = { authors: ['Ada Lovelace'], categories: ['Canals', 'Locks'], durationSeconds: 3624 };
        const later = { authors: null, categories: [], durationSeconds: null };

        await storeItems(database, 1, [{ ...CANAL, ...first }]);
        await expect(rest()).resolves.toStrictEqual([first]);

        await expect(storeItems(database, 1, [{ ...CANAL, ...later }])).resolves.toBe(0);
        await expect(rest()).resolves.toStrictEqual([later]);
    });

    it('is given them when it was stored before they were kept, even if it is too old to be taken in', async () => {
        const database = orm(env.DB);
        const { authors, categories, durationSeconds } = schema.item;
        await storeItems(database, 1, [CANAL]);
        await database.update(schema.item).set({ authors: null, categories: null, durationSeconds: null });
        const now = { ...CANAL, authors: ['Ada Lovelace'], categories: ['Canals'] };

        await expect(storeItems(database, 1, [], [now])).resolves.toBe(0);
        // Another feed that carries it changes nothing of it.
        await storeItems(database, 2, [{ ...now, authors: ['Grace Hopper'] }]);

        await expect(
            database.select({ authors, categories, durationSeconds }).from(schema.item),
        ).resolves.toStrictEqual([{ authors: ['Ada Lovelace'], categories: ['Canals'], durationSeconds: null }]);
    });

    it('stores as many as a feed can bring at once, whatever is kept of each', async () => {
        const database = orm(env.DB);
        const many = Array.from({ length: 50 }, (_unused, index) => ({
            ...CANAL,
            guid: null,
            title: `"Canal" ${String(index)}`,
            link: `https://paper.example/canal-${String(index)}`,
            authors: ['Ada Lovelace', 'Grace Hopper'],
            categories: ['Canals', 'Locks'],
            durationSeconds: 3624,
        }));

        await expect(storeItems(database, 1, many)).resolves.toBe(50);
        await expect(storeItems(database, 1, many)).resolves.toBe(0);

        const stored = await database.select().from(schema.item).where(eq(schema.item.title, '"Canal" 49'));
        expect(stored).toMatchObject([
            {
                sourceId: 1,
                summary: 'It opens.',
                publishedOn: '2001-06-15',
                imageUrl: null,
                imageLookedUp: false,
                authors: ['Ada Lovelace', 'Grace Hopper'],
                categories: ['Canals', 'Locks'],
                durationSeconds: 3624,
            },
        ]);
    });

    it('keeps its score', async () => {
        const database = orm(env.DB);
        await storeItems(database, 1, [CANAL]);
        const id = await itemId(CANAL.link);
        await database.insert(schema.score).values({
            username: 'ada',
            itemId: id,
            score: 80,
            category: 'keep',
            topic: 'Science',
            reason: '',
            model: 'test',
            preferencesVersionId: 1,
        });

        await storeItems(database, 1, [{ ...CANAL, title: 'A lock' }]);

        await expect(database.select().from(schema.score).all()).resolves.toMatchObject([{ itemId: id, score: 80 }]);
    });

    it('puts right an older one it has, and does not store one it has not', async () => {
        const database = orm(env.DB);
        await storeItems(database, 1, [CANAL]);
        const unseen = { ...CANAL, guid: 'story-0', title: 'A ford', link: 'https://paper.example/ford' };

        await expect(storeItems(database, 1, [], [{ ...CANAL, title: 'A lock' }, unseen])).resolves.toBe(0);

        await expect(words()).resolves.toStrictEqual([{ title: 'A lock', summary: 'It opens.' }]);
    });

    it('leaves alone one whose old link another story has now', async () => {
        const database = orm(env.DB);
        const moved = { ...CANAL, link: 'https://paper.example/2001/canal' };
        await storeItems(database, 1, [CANAL]);
        await storeItems(database, 1, [moved]);

        // Run after run, since what one learns wrongly shows in the next.
        for (let run = 0; run < 3; run += 1) {
            await storeItems(database, 1, [moved, { ...CANAL, guid: 'story-2', title: 'A ford' }]);

            await expect(database.select().from(schema.item).all()).resolves.toMatchObject([
                { title: 'A canal', link: moved.link },
            ]);
        }
    });
});

describe(collect, () => {
    beforeEach(seed);

    it('keeps the authors of an article alone: a video’s feed names its channel, a podcast’s its show', async () => {
        const database = orm(env.DB);
        await database
            .insert(schema.source)
            .values({ id: 4, name: 'Channel', feedUrl: 'https://channel.example/feed', kind: 'watch' });
        await addFollows('ada', { sourceId: 4 });
        const feed = (host: string) => ({
            type: 'application/rss+xml',
            body: rss(host, [
                {
                    title: `From ${host}`,
                    link: `https://${host}/piece`,
                    at: 'Fri, 15 Jun 2001 10:00:00 GMT',
                    rest: '<dc:creator>Ada Lovelace</dc:creator>',
                },
            ]),
        });
        site({
            'https://paper.example/feed': feed('paper.example'),
            'https://channel.example/feed': feed('channel.example'),
        });

        await collect(env, 'ada', NOW);

        const { title, authors } = schema.item;
        await expect(database.select({ title, authors }).from(schema.item).orderBy(title).all()).resolves.toStrictEqual(
            [
                { title: 'From channel.example', authors: null },
                { title: 'From paper.example', authors: ['Ada Lovelace'] },
            ],
        );
    });
});

describe(runPipeline, () => {
    beforeEach(seed);

    const PAGES = {
        'https://paper.example/feed': {
            type: 'application/rss+xml',
            body: paper([
                { path: 'bridge', title: 'A bridge' },
                { path: 'canal', title: 'A canal', image: 'https://cdn.example/canal.jpg' },
                { path: 'match', title: 'A match' },
            ]),
        },
        'https://paper.example/bridge': {
            type: 'text/html; charset=utf-8',
            body: '<meta property="og:image" content="/bridge.jpg">',
        },
        'https://paper.example/': { type: 'text/html', body: '<link rel="icon" href="/icon.png">' },
        'https://paper.example/icon.png': { type: 'image/png', body: PNG },
    };

    it('stores, scores, groups and pictures what is new, under its own name', async () => {
        const asked = site(PAGES);
        const { create, client } = model({ 'A bridge': 80, 'A canal': 60, 'A match': 10 }, ['A bridge', 'A canal']);

        const summary = await runPipeline(env, 'ada', { now: NOW, client });

        expect(summary).toStrictEqual({
            feeds: 2,
            freshFeeds: 0,
            unchangedFeeds: 0,
            failedFeeds: [{ source: 'Paper', error: 'HTTP 404', lastCollected: null }],
            itemsStored: 3,
            brought: [1],
            newItems: 3,
            scored: 3,
            unscored: 0,
            stopped: [],
            faults: [],
            inputTokens: 300,
            cacheWriteTokens: 0,
            cacheReadTokens: 0,
            outputTokens: 60,
            groupingAsked: 2,
            clustersAdded: 1,
            itemsGrouped: 2,
            groupingStopped: null,
            groupingInputTokens: 300,
            groupingOutputTokens: 10,
            appleIdsFound: 0,
            podcastsAsked: 0,
            appleLinksFound: 0,
            appleFailed: [],
            pagesAsked: 1,
            imagesFound: 1,
            sitesAsked: 1,
            iconsFound: 1,
        });
        expect(JSON.stringify(create.mock.calls[0]?.[0].system)).toContain("Today's date is 2001-07-01.");
        expect(asked.map((request) => request.url)).toStrictEqual([
            'https://paper.example/feed',
            'https://paper.example/science/feed',
            'https://paper.example/bridge',
            'https://paper.example/',
            'https://paper.example/icon.png',
        ]);
        expect(asked.every((request) => request.headers.get('User-Agent') === AGENT)).toBe(true);

        const database = orm(env.DB);
        const items = await database.select().from(schema.item).orderBy(schema.item.title).all();
        expect(items).toMatchObject([
            { title: 'A bridge', sourceId: 1, imageUrl: 'https://paper.example/bridge.jpg', imageLookedUp: true },
            { title: 'A canal', imageUrl: 'https://cdn.example/canal.jpg', imageLookedUp: false },
            { title: 'A match', imageUrl: null, imageLookedUp: false },
        ]);
        await expect(database.select().from(schema.score).all()).resolves.toMatchObject(
            Array.from({ length: 3 }, () => ({ model: 'claude-haiku-5-5', preferencesVersionId: 3 })),
        );
        await expect(database.select().from(schema.siteIcon).all()).resolves.toMatchObject([
            { host: 'paper.example', dataUrl: `data:image/png;base64,${PNG.toBase64()}` },
        ]);
        await expect(database.select().from(schema.cluster).all()).resolves.toMatchObject([{ label: 'One story' }]);
        await expect(database.select().from(schema.clusterItem).all()).resolves.toHaveLength(2);
    });

    it('changes nothing on a second run, and asks no page, site or model again', async () => {
        site(PAGES);
        await runPipeline(env, 'ada', { now: NOW, client: model({ 'A bridge': 80 }).client });
        const database = orm(env.DB);
        const read = async () => ({
            items: await database.select().from(schema.item).all(),
            scores: await database.select().from(schema.score).all(),
            icons: await database.select().from(schema.siteIcon).all(),
        });
        const before = await read();
        const asked = site(PAGES);
        const { create, client } = model({});

        const summary = await runPipeline(env, 'ada', { now: LATER, client });

        expect(summary).toMatchObject({ newItems: 0, scored: 0, unscored: 0, pagesAsked: 0, sitesAsked: 0 });
        expect(create).not.toHaveBeenCalled();
        // The other feed answered 404, which another hour does not change.
        expect(asked.map((request) => request.url)).toStrictEqual(['https://paper.example/feed']);
        await expect(read()).resolves.toStrictEqual(before);
    });

    it('does not read again a feed whose site says it has not changed, once its items are stored', async () => {
        const feed = PAGES['https://paper.example/feed'];
        const versions = ['"one"', '"one"', '"two"'];
        const sent: (string | null)[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            const request = new Request(input, init);
            if (request.url !== 'https://paper.example/feed') {
                return new Response('', { status: 404 });
            }
            const known = request.headers.get('If-None-Match');
            const etag = versions[sent.length] ?? '';
            sent.push(known);
            return known === etag
                ? new Response(null, { status: 304 })
                : new Response(feed.body, { headers: { 'Content-Type': feed.type, etag } });
        });
        const { client } = model({});

        const runs = [
            await runPipeline(env, 'ada', { now: NOW, client }),
            await runPipeline(env, 'ada', { now: LATER, client }),
            await runPipeline(env, 'ada', { now: LATER_STILL, client }),
        ];

        expect(runs.map(({ unchangedFeeds, itemsStored }) => ({ unchangedFeeds, itemsStored }))).toStrictEqual([
            { unchangedFeeds: 0, itemsStored: 3 },
            { unchangedFeeds: 1, itemsStored: 0 },
            { unchangedFeeds: 0, itemsStored: 0 },
        ]);
        expect(sent).toStrictEqual([null, '"one"', '"one"']);
        await expect(
            orm(env.DB).select({ etag: schema.source.feedEtag }).from(schema.source).orderBy(schema.source.id).all(),
        ).resolves.toStrictEqual([{ etag: '"two"' }, { etag: null }, { etag: null }]);
    });

    it('takes twelve stories of a feed that is new, and then all it has had since', async () => {
        const at = (day: number) => `${String(day)} Jul 2001 10:00:00 GMT`;
        const pieces = (day: number, count: number) =>
            Array.from({ length: count }, (_unused, index) => ({
                title: `Piece ${String(day)}-${String(index)}`,
                link: `https://paper.example/${String(day)}/${String(index)}`,
                at: at(day),
            }));
        const { client } = model({});
        const runOn = async (day: number, stories: ReturnType<typeof pieces>): Promise<number> => {
            site({ 'https://paper.example/feed': { type: 'application/rss+xml', body: rss('Paper', stories) } });
            const { itemsStored } = await runPipeline(env, 'ada', {
                now: new Date(`2001-07-0${String(day)}T12:00:00Z`),
                client,
            });
            return itemsStored;
        };

        await expect(runOn(1, pieces(1, 20))).resolves.toBe(12);
        // The eight passed over on the first day are from within a day of it, so they come now.
        await expect(runOn(2, [...pieces(2, 15), ...pieces(1, 20)])).resolves.toBe(23);
        await expect(runOn(4, [...pieces(4, 15), ...pieces(1, 20)])).resolves.toBe(15);
    });

    it('asks for a feed whole when another version of the parser read it', async () => {
        const feed = PAGES['https://paper.example/feed'];
        const sent: (string | null)[] = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            const request = new Request(input, init);
            if (request.url !== 'https://paper.example/feed') {
                return new Response('', { status: 404 });
            }
            sent.push(request.headers.get('If-None-Match'));
            return new Response(feed.body, { headers: { 'Content-Type': feed.type, etag: '"one"' } });
        });
        const { client } = model({});
        const database = orm(env.DB);

        await runPipeline(env, 'ada', { now: NOW, client });
        await database.update(schema.source).set({ feedParser: 0 }).where(eq(schema.source.id, 1));
        // Within the hour, since that rule is for what this parser has read.
        await runPipeline(env, 'ada', { now: NOW, client });
        await runPipeline(env, 'ada', { now: LATER, client });

        expect(sent).toStrictEqual([null, null, '"one"']);
    });

    it('says of a feed that fails when it last answered, changed or not', async () => {
        let answer: () => Response = () => new Response(null, { status: 304 });
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) =>
            new Request(input, init).url === 'https://paper.example/feed'
                ? answer()
                : new Response('', { status: 404 }),
        );
        const { client } = model({});

        await runPipeline(env, 'ada', { now: NOW, client });
        answer = () => new Response('', { status: 500 });
        const later = await runPipeline(env, 'ada', { now: new Date('2001-07-09T12:00:00Z'), client });

        expect(later.failedFeeds).toStrictEqual([
            { source: 'Paper', error: 'HTTP 500', lastCollected: '2001-07-01' },
            { source: 'Paper', error: 'HTTP 404', lastCollected: null },
        ]);
    });

    it('asks a page with a fault that may pass again in later runs, three times in all, and keeps why', async () => {
        const feed = PAGES['https://paper.example/feed'];
        let status = 503;
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
            const { url } = new Request(input, init);
            return url === 'https://paper.example/feed'
                ? new Response(feed.body, { headers: { 'Content-Type': feed.type } })
                : new Response('', { status: url === 'https://paper.example/bridge' ? status : 404 });
        });
        const { client } = model({ 'A bridge': 80 });
        const database = orm(env.DB);
        const bridge = async () =>
            database
                .select({ error: schema.item.imageError, isDone: schema.item.imageLookedUp })
                .from(schema.item)
                .where(eq(schema.item.title, 'A bridge'))
                .get();
        // The database's own clock says when a page was last asked.
        const pagesAt = async (hours: number): Promise<number> => {
            const now = new Date(Date.now() + hours * 3_600_000);
            return (await picture(env, 'ada', now)).pagesAsked;
        };
        await runPipeline(env, 'ada', { now: NOW, client });
        await database.update(schema.item).set({ createdAt: schema.NOW });

        await expect(bridge()).resolves.toStrictEqual({ error: 'HTTP 503', isDone: false });
        await expect(pagesAt(0)).resolves.toBe(0);
        await expect(pagesAt(2)).resolves.toBe(1);
        await expect(pagesAt(4)).resolves.toBe(1);
        await expect(bridge()).resolves.toStrictEqual({ error: 'HTTP 503', isDone: true });
        await expect(pagesAt(6)).resolves.toBe(0);

        // A refusal is taken at its word.
        status = 403;
        await database.update(schema.item).set({ imageLookedUp: false, imageFailures: 0, imageError: null });
        await expect(pagesAt(2)).resolves.toBe(1);
        await expect(bridge()).resolves.toStrictEqual({ error: 'HTTP 403', isDone: true });
    });

    it('asks a page and a site once, whatever they answer', async () => {
        site({ 'https://paper.example/feed': PAGES['https://paper.example/feed'] });
        const { client } = model({ 'A bridge': 80 });

        await expect(runPipeline(env, 'ada', { now: NOW, client })).resolves.toMatchObject({
            pagesAsked: 1,
            imagesFound: 0,
            sitesAsked: 1,
            iconsFound: 0,
        });
        await expect(runPipeline(env, 'ada', { now: NOW, client })).resolves.toMatchObject({
            pagesAsked: 0,
            sitesAsked: 0,
        });

        await expect(orm(env.DB).select().from(schema.siteIcon).all()).resolves.toMatchObject([
            { host: 'paper.example', dataUrl: null },
        ]);
    });

    it('scores a named source again and leaves every other score alone', async () => {
        site({
            'https://paper.example/feed': PAGES['https://paper.example/feed'],
            'https://gone.example/old': { type: 'text/html', body: '' },
        });
        const database = orm(env.DB);
        await database.insert(schema.item).values({
            id: '00000000aa',
            sourceId: 3,
            title: 'An old piece',
            link: 'https://gone.example/old',
            publishedOn: '2001-06-01' as Day,
        });
        await database.insert(schema.score).values({
            username: 'ada',
            itemId: '00000000aa',
            score: 70,
            category: 'keep',
            topic: 'Science',
            reason: '',
            model: 'test',
            preferencesVersionId: 1,
        });
        await runPipeline(env, 'ada', { now: NOW, client: model({ 'A bridge': 55 }).client });
        const { create, client } = model({ 'A bridge': 90, 'An old piece': 5 });

        const summary = await runPipeline(env, 'ada', { now: NOW, client, rescore: { sources: [1] } });

        expect(summary).toMatchObject({ newItems: 0, scored: 3, unscored: 0 });
        // A request to score each of the source's three items, and none to group the two kept, asked about already.
        expect(create.mock.calls).toHaveLength(3);
        const scores = await database
            .select({ title: schema.item.title, score: schema.score.score })
            .from(schema.score)
            .innerJoin(schema.item, eq(schema.item.id, schema.score.itemId))
            .orderBy(schema.item.title)
            .all();
        expect(scores).toStrictEqual([
            { title: 'A bridge', score: 90 },
            { title: 'A canal', score: 0 },
            { title: 'A match', score: 0 },
            { title: 'An old piece', score: 70 },
        ]);
    });

    it('scores again what the reading view could still show, and not what the user closed or what has aged out', async () => {
        site({
            'https://paper.example/feed': PAGES['https://paper.example/feed'],
            'https://gone.example/old': { type: 'text/html', body: '' },
        });
        const database = orm(env.DB);
        await database.insert(schema.item).values({
            id: '00000000aa',
            sourceId: 3,
            title: 'An old piece',
            link: 'https://gone.example/old',
            publishedOn: '2001-01-01' as Day,
            createdAt: '2001-01-01T00:00:00.000Z' as Moment,
            updatedAt: '2001-01-01T00:00:00.000Z' as Moment,
        });
        await database.insert(schema.score).values({
            username: 'ada',
            itemId: '00000000aa',
            score: 70,
            category: 'keep',
            topic: 'Science',
            reason: '',
            model: 'test',
            preferencesVersionId: 1,
        });
        await runPipeline(env, 'ada', { now: NOW, client: model({ 'A bridge': 55 }).client });
        const canal = await database.select().from(schema.item).where(eq(schema.item.title, 'A canal')).get();
        const match = await database.select().from(schema.item).where(eq(schema.item.title, 'A match')).get();
        await addUser('grace');
        await database.insert(schema.itemState).values([
            { username: 'ada', itemId: canal?.id ?? '', state: 'read' },
            // What another user closed is still open for this one.
            { username: 'grace', itemId: match?.id ?? '', state: 'read' },
        ]);
        const { client } = model({ 'A bridge': 90, 'A canal': 99, 'A match': 60, 'An old piece': 5 });

        const summary = await runPipeline(env, 'ada', { now: NOW, client, rescore: { readingView: true } });

        expect(summary).toMatchObject({ newItems: 0, scored: 2, unscored: 0 });
        const scores = await database
            .select({ title: schema.item.title, score: schema.score.score })
            .from(schema.score)
            .innerJoin(schema.item, eq(schema.item.id, schema.score.itemId))
            .orderBy(schema.item.title)
            .all();
        expect(scores).toStrictEqual([
            { title: 'A bridge', score: 90 },
            { title: 'A canal', score: 0 },
            { title: 'A match', score: 60 },
            { title: 'An old piece', score: 70 },
        ]);
    });

    it('scores for each user what their own feeds carry, by their own preferences, and for nobody else', async () => {
        site({ 'https://paper.example/feed': PAGES['https://paper.example/feed'] });
        const database = orm(env.DB);
        // Grace has said nothing of their preferences, and joan follows the other section alone.
        await addFollows('grace', { sourceId: 1 });
        await addFollows('joan', { sourceId: 2 });
        await database.insert(schema.item).values({
            id: '00000000bb',
            sourceId: 3,
            title: 'In two feeds',
            link: 'https://gone.example/two',
            publishedOn: '2001-06-15' as Day,
            createdAt: '2001-06-30T00:00:00.000Z' as Moment,
            updatedAt: '2001-06-30T00:00:00.000Z' as Moment,
        });
        await database.insert(schema.itemAlsoIn).values({ itemId: '00000000bb', sourceId: 2 });
        const { create, client } = model({ 'A bridge': 80, 'In two feeds': 60 });

        const scored = async (): Promise<string[]> => {
            const all = await database.selectDistinct({ username: schema.score.username }).from(schema.score).all();
            return all.map(({ username }) => username).toSorted();
        };

        await expect(runPipeline(env, 'ada', { now: NOW, client })).resolves.toMatchObject({ newItems: 4, scored: 4 });
        await expect(scored()).resolves.toStrictEqual(['ada']);
        await expect(runPipeline(env, 'grace', { now: NOW, client })).resolves.toMatchObject({
            itemsStored: 0,
            newItems: 3,
            scored: 3,
        });
        await expect(runPipeline(env, 'joan', { now: NOW, client })).resolves.toMatchObject({ newItems: 1, scored: 1 });

        const scores = await database
            .select({ username: schema.score.username, title: schema.item.title })
            .from(schema.score)
            .innerJoin(schema.item, eq(schema.item.id, schema.score.itemId))
            .orderBy(schema.score.username, schema.item.title)
            .all();
        expect(scores.map(({ username, title }) => `${username}: ${title}`)).toStrictEqual([
            'ada: A bridge',
            'ada: A canal',
            'ada: A match',
            'ada: In two feeds',
            'grace: A bridge',
            'grace: A canal',
            'grace: A match',
            'joan: In two feeds',
        ]);
        const asked = create.mock.calls.map(([body]) => JSON.stringify(body.system));
        expect(asked.filter((prompt) => prompt.includes('How they stand.'))).toHaveLength(4);
        // Nothing is scored twice.
        await expect(runPipeline(env, 'ada', { now: NOW, client })).resolves.toMatchObject({ scored: 0, unscored: 0 });
    });

    it('asks only the feeds its user follows, and none that answered within the hour, whoever asked', async () => {
        const feed = { type: 'application/rss+xml', body: paper([{ path: 'bridge', title: 'A bridge' }]) };
        const asked = site({ 'https://paper.example/feed': feed });
        await addFollows('grace', { sourceId: 1 }, { sourceId: 3 });
        const { client } = model({});
        const askedAt = async (username: string, now: Date): Promise<string[]> => {
            asked.length = 0;
            await runPipeline(env, username, { now, client });
            return asked.map(({ url }) => url);
        };

        await expect(askedAt('ada', NOW)).resolves.toStrictEqual([
            'https://paper.example/feed',
            'https://paper.example/science/feed',
        ]);
        // The one that ada's run asked is fresh; grace's other never was asked.
        await expect(askedAt('grace', new Date('2001-07-01T12:30:00Z'))).resolves.toStrictEqual([
            'https://gone.example/feed',
        ]);
        await expect(askedAt('ada', new Date('2001-07-01T12:59:59Z'))).resolves.toStrictEqual([]);
        await expect(askedAt('ada', LATER)).resolves.toContain('https://paper.example/feed');
        await expect(
            orm(env.DB).select({ username: schema.score.username }).from(schema.score).orderBy(schema.score.username),
        ).resolves.toStrictEqual([{ username: 'ada' }, { username: 'grace' }]);
    });

    it('finds pictures for what made the cut for its user, and asks a page that two of them share once', async () => {
        const asked = site(PAGES);
        await addFollows('grace', { sourceId: 1 });
        await runPipeline(env, 'ada', { now: NOW, client: model({ 'A match': 80 }).client });
        const pages = (): string[] => asked.map(({ url }) => url).filter((url) => /bridge$|match$/v.test(url));
        expect(pages()).toStrictEqual(['https://paper.example/match']);

        const { client } = model({ 'A bridge': 80, 'A match': 80 });

        await expect(runPipeline(env, 'grace', { now: NOW, client })).resolves.toMatchObject({ pagesAsked: 1 });
        expect(pages()).toStrictEqual(['https://paper.example/match', 'https://paper.example/bridge']);
    });

    it('holds to the priority on a source that carries an item another source brought in first', async () => {
        site({
            'https://first.example/feed': {
                type: 'application/rss+xml',
                body: paper([{ path: 'a', title: 'A bridge' }]),
            },
            'https://second.example/feed': {
                type: 'application/rss+xml',
                body: paper([{ path: 'a', title: 'A bridge' }]),
            },
        });
        const database = orm(env.DB);
        await database.insert(schema.source).values([
            { id: 11, name: 'First', feedUrl: 'https://first.example/feed', kind: 'read' },
            { id: 12, name: 'Second', feedUrl: 'https://second.example/feed', kind: 'read' },
        ]);
        await addFollows('grace', { sourceId: 12, priority: 'always shown' });
        // One who stopped following the second feed is not held to what they once thought of it.
        await addFollows('joan', { sourceId: 11 }, { sourceId: 12, active: false, priority: 'always shown' });
        const { create, client } = model({ 'A bridge': 10 });
        const scores = async (): Promise<Record<string, number>> => {
            const found = await database.select().from(schema.score).all();
            return Object.fromEntries(found.map(({ username, score }) => [username, score]));
        };

        await runPipeline(env, 'grace', { now: NOW, client });
        await runPipeline(env, 'joan', { now: NOW, client });

        await expect(scores()).resolves.toStrictEqual({ grace: 50, joan: 10 });
        const asked = create.mock.calls.map(([body]) => JSON.stringify(body.messages));
        expect(asked.filter((said) => said.includes('source: Second'))).toHaveLength(1);

        const again = model({ 'A bridge': 70 });
        await runPipeline(env, 'grace', { now: NOW, client: again.client, rescore: { sources: [12] } });

        await expect(scores()).resolves.toStrictEqual({ grace: 70, joan: 10 });
    });

    it('scores for one who comes to follow a feed only what could still be shown', async () => {
        site({});
        const database = orm(env.DB);
        const piece = { sourceId: 2, publishedOn: '2001-01-01' as Day };
        await database.insert(schema.item).values(
            [
                { id: '00000000c1', day: '2001-06-30' },
                { id: '00000000c2', day: '2001-01-01' },
            ].map(({ id, day }) => {
                const at = `${day}T00:00:00.000Z` as Moment;
                return { ...piece, id, title: id, link: `https://paper.example/${id}`, createdAt: at, updatedAt: at };
            }),
        );

        await runPipeline(env, 'ada', { now: NOW, client: model({}).client });

        const scores = await database.select({ id: schema.score.itemId }).from(schema.score).all();
        expect(scores).toStrictEqual([{ id: '00000000c1' }]);
    });

    it('leaves out only the item the model stops at', async () => {
        site({ 'https://paper.example/feed': PAGES['https://paper.example/feed'] });
        const { create: scoring } = model({ 'A bridge': 90 });
        const { create, client } = modelClient(async (body) =>
            contentOf(body).includes('headline: A canal') ? silence('refusal') : scoring(body),
        );

        const outcome = await runPipeline(env, 'ada', { now: NOW, client });

        expect(outcome).toMatchObject({ scored: 3, unscored: 0, stopped: ['refusal: left out "A canal"'] });
        expect(create.mock.calls).toHaveLength(3);
        const scores = await orm(env.DB)
            .select({ title: schema.item.title, score: schema.score.score, category: schema.score.category })
            .from(schema.score)
            .innerJoin(schema.item, eq(schema.item.id, schema.score.itemId))
            .orderBy(schema.item.title)
            .all();
        expect(scores).toStrictEqual([
            { title: 'A bridge', score: 90, category: 'keep' },
            { title: 'A canal', score: 0, category: 'Could not be scored' },
            { title: 'A match', score: 0, category: 'Lower ranked' },
        ]);
    });

    it('leaves everything for the next run when the model stops at every item', async () => {
        site({ 'https://paper.example/feed': PAGES['https://paper.example/feed'] });
        const { client } = modelClient(() => silence('max_tokens'));

        await expect(runPipeline(env, 'ada', { now: NOW, client })).resolves.toMatchObject({
            scored: 0,
            unscored: 3,
            stopped: ['max_tokens'],
            pagesAsked: 0,
        });
        // Still new to them, having never been scored.
        await expect(
            runPipeline(env, 'ada', { now: NOW, client: model({ 'A match': 10 }).client }),
        ).resolves.toMatchObject({
            itemsStored: 0,
            newItems: 3,
            scored: 3,
            unscored: 0,
        });
    });
});
