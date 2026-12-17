import { FOUND_SOURCES, type FoundSource, type Source, dayOf, momentOf } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { ORIGIN, addFollows, addUser, callAsUser } from '../helpers';

// What ada is told there is to follow at a URL she pastes, while grace follows sources and turns some down.

const DAY_MS = 24 * 60 * 60 * 1000;

/** A feed whose latest items are so many days apart. */
function rss(title: string, { about = '', days = 7, inItem = '' } = {}): string {
    const items = ['one', 'two', 'three', 'four'].map((name, index) => {
        const at = new Date(Date.now() - index * days * DAY_MS).toUTCString();
        return `<item><title>${title} ${name}</title><link>https://any.example/${name}</link><pubDate>${at}</pubDate>${inItem}</item>`;
    });
    return `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title><description>${about}</description>${items.join('')}</channel></rss>`;
}

function link(href: string, title = 'Feed'): string {
    return `<link rel="alternate" type="application/rss+xml" title="${title}" href="${href}">`;
}

function page(...links: string[]): string {
    return `<!doctype html><html><head>${links.join('')}</head><body>Hello</body></html>`;
}

/** The sites there are, by address. Any other answers with a 404. Answers the addresses that were asked. */
function world(sites: Record<string, string>): string[] {
    const asked: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const { url } = new Request(input);
        asked.push(url);
        const body = sites[url];
        return body === undefined ? new Response('Nothing here', { status: 404 }) : new Response(body);
    });
    return asked;
}

async function post(path: string, body: object, username = 'ada'): Promise<Response> {
    const init = { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify(body) };
    return callAsUser(path, init, username);
}

async function find(url: string): Promise<FoundSource[]> {
    const response = await post('/api/sources/find', { url });
    expect(response.status).toBe(200);
    return valibot.parse(FOUND_SOURCES, await response.json()).found;
}

async function refusal(url: string): Promise<string> {
    const response = await post('/api/sources/find', { url });
    expect(response.ok).toBe(false);
    return (await response.json<{ errorMessage: string }>()).errorMessage;
}

beforeEach(async () => {
    await addUser('ada');
    await addUser('grace');
});

describe('finding what there is to follow at a URL', () => {
    it('finds the feed that a site names, and what it is, and adds it as found', async () => {
        world({
            'https://canal.example/': page(link('/comments/feed', 'Comments'), link('/feed')),
            'https://canal.example/feed': rss('Canal Weekly', { about: 'Slow boats' }),
        });

        const [found, ...others] = await find('canal.example');

        expect(others).toStrictEqual([]);
        expect(found).toStrictEqual({
            source: {
                id: null,
                name: 'Canal Weekly',
                section: null,
                kind: 'read',
                description: 'Slow boats',
                site: null,
                icon: null,
                following: false,
                priority: 'normal',
                feedUrl: 'https://canal.example/feed',
                followedBy: [],
            },
            latest: ['Canal Weekly one', 'Canal Weekly two', 'Canal Weekly three'],
            newest: dayOf(momentOf(new Date())),
            add: {
                name: 'Canal Weekly',
                feedUrl: 'https://canal.example/feed',
                kind: 'read',
                cadence: 'weekly',
                description: 'Slow boats',
            },
            stopped: false,
        });

        const added = await post('/api/settings/sources', found?.add ?? {});

        expect(added.status).toBe(201);
        await expect(find('https://canal.example/feed')).resolves.toMatchObject([{ source: { following: true } }]);
    });

    it('takes a feed of a site whose others are sections of one publication for another of them', async () => {
        world({ 'https://canal.example/tea/rss': rss('Tea') });
        const section = { name: 'Canal Weekly', section: 'Boats', kind: 'read' } as const;
        await orm(env.DB)
            .insert(schema.source)
            .values({ ...section, feedUrl: 'https://canal.example/boats/rss' });
        await addFollows('ada', { sourceId: 1 });

        const [found] = await find('https://canal.example/tea/rss');

        expect(found).toMatchObject({
            source: { name: 'Canal Weekly', section: 'Tea' },
            add: { name: 'Canal Weekly', section: 'Tea' },
        });
    });

    it('passes over the description of a site whose owner wrote none', async () => {
        world({ 'https://blog.example/rss': rss('Blog', { about: 'Recent content on Blog' }) });

        const [found] = await find('https://blog.example/rss');

        expect(found?.source.description).toBeNull();
    });

    it.each([
        {
            what: 'a channel',
            url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC1',
            days: 30,
            is: ['watch', 'monthly'],
        },
        {
            what: 'a podcast',
            url: 'https://audio.example/rss',
            days: 1,
            inItem: '<enclosure url="https://audio.example/1.mp3" type="audio/mpeg"/>',
            is: ['listen', 'daily'],
        },
        { what: 'a blog', url: 'https://blog.example/rss', days: 10, is: ['read', 'weekly'] },
    ])('tells the kind and the cadence of $what', async ({ url, is, ...feed }) => {
        world({ [url]: rss('It', feed) });

        const [found] = await find(url);

        expect([found?.add.kind, found?.add.cadence]).toStrictEqual(is);
    });

    it('finds the feed of a show in Apple Podcasts, and keeps its id there', async () => {
        world({
            'https://itunes.apple.com/lookup?id=77&entity=podcast': JSON.stringify({
                results: [{ feedUrl: 'https://audio.example/rss' }],
            }),
            'https://audio.example/rss': rss('Lock Talk', {
                inItem: '<enclosure url="https://audio.example/1.mp3" type="audio/mpeg"/>',
            }),
        });

        const found = await find('https://podcasts.apple.com/us/podcast/lock-talk/id77');

        expect(found).toMatchObject([
            {
                source: { site: 'https://podcasts.apple.com/podcast/id77' },
                add: { kind: 'listen', applePodcastsId: 77 },
            },
        ]);
    });

    it('lists each feed a site names, but one given in two formats once', async () => {
        world({
            'https://paper.example/': page(link('/rss'), link('/rss2'), link('/boats'), link('/gone')),
            'https://paper.example/rss': rss('Paper'),
            'https://paper.example/rss2': rss('Paper'),
            'https://paper.example/boats': rss('Paper: Boats'),
        });

        const found = await find('https://paper.example');

        expect(found.map(({ add }) => add.feedUrl)).toStrictEqual([
            'https://paper.example/rss',
            'https://paper.example/boats',
        ]);
    });

    it.each([
        { url: 'canals', says: "That isn't a URL." },
        { url: 'mailto:ada@example.com', says: "That isn't a URL." },
        { url: 'https://gone.example', says: "That site didn't answer: HTTP 404" },
        { url: 'https://plain.example', says: 'That site has no feed to follow.' },
        { url: 'https://broken.example', says: "That site's feed can't be read." },
    ])('says why there is nothing at $url', async ({ url, says }) => {
        world({
            'https://plain.example/': page(),
            'https://broken.example/': page(link('/feed')),
        });

        await expect(refusal(url)).resolves.toBe(says);
    });

    it('refuses a private feed, pasted or named by a page, and asks for neither', async () => {
        const asked = world({ 'https://paid.example/': page(link('/feed?token=abc')) });

        await expect(refusal('https://paid.example/feed?token=abc')).resolves.toContain('looks private');
        await expect(refusal('https://paid.example')).resolves.toContain('looks private');
        expect(asked).toStrictEqual(['https://paid.example/']);
    });
});

describe('a feed that is already here', () => {
    const PAPER = { name: 'The Paper', kind: 'read', feedUrl: 'https://www.paper.example/feed' } as const;

    beforeEach(async () => {
        await orm(env.DB)
            .insert(schema.source)
            .values({ id: 1, ...PAPER, description: 'As grace has it' });
        // Without the https and the www, as someone may paste it.
        world({
            'http://paper.example/feed': rss('Paper RSS'),
            [PAPER.feedUrl]: rss('Paper RSS'),
        });
    });

    it('is told as it is here, with who follows it, however its address is written', async () => {
        await addFollows('grace', { sourceId: 1 });

        const [found] = await find('http://paper.example/feed');

        expect(found).toMatchObject({
            source: { name: 'The Paper', description: 'As grace has it', following: false, followedBy: ['grace'] },
            add: { feedUrl: PAPER.feedUrl },
            stopped: false,
        });
        expect((await post('/api/settings/sources', found?.add ?? {})).status).toBe(201);
        await expect(find(PAPER.feedUrl)).resolves.toMatchObject([{ source: { following: true } }]);
    });

    it('is told as if it were new when only someone else turned it down', async () => {
        const elsewhere = 'https://www.paper.example/other';
        world({
            [PAPER.feedUrl]: rss('Paper RSS'),
            [elsewhere]: rss('Paper RSS'),
        });
        const [unknown] = await find(elsewhere);
        await addFollows('grace', { sourceId: 1, active: false, inactiveReason: 'Too loud' });

        const [found] = await find(PAPER.feedUrl);

        // But for its address, it is what a feed nobody ever heard of is.
        expect(found).toStrictEqual({
            ...unknown,
            source: { ...unknown?.source, feedUrl: PAPER.feedUrl },
            add: { ...unknown?.add, feedUrl: PAPER.feedUrl },
        });
    });

    it('can be followed again by one who turned it down', async () => {
        await addFollows('ada', { sourceId: 1, active: false, inactiveReason: 'Too loud' });

        const [found] = await find(PAPER.feedUrl);

        expect(found).toMatchObject({ source: { id: 1, following: false }, stopped: true });

        const init = { method: 'PUT', headers: { origin: ORIGIN }, body: '{}' };
        const response = await callAsUser(`/api/settings/sources/${String(found?.source.id)}/following`, init);

        await expect(response.json<Source>()).resolves.toMatchObject({ active: true });
    });

    it('is told, and not the same feed in another format with another name and an item behind', async () => {
        await addFollows('ada', { sourceId: 1 });
        const feed = rss('Paper');
        world({
            'https://paper.example/': page(link('/atom'), link('https://www.paper.example/feed')),
            'https://paper.example/atom': feed
                .replace('<title>Paper</title>', '<title>Paper | All of it</title>')
                .replace(/<item>.*?<\/item>/v, ''),
            [PAPER.feedUrl]: feed,
        });

        await expect(find('https://paper.example')).resolves.toMatchObject([
            { source: { name: 'The Paper', following: true }, add: { feedUrl: PAPER.feedUrl } },
        ]);
    });

    it("leaves a new source of the same name apart by its site's name", async () => {
        await addFollows('grace', { sourceId: 1 });
        world({ 'https://other.example/feed': rss('The Paper') });

        const [found] = await find('https://other.example/feed');

        expect(found?.add.name).toBe('The Paper (other.example)');
    });

    it('leaves a new one of its own site and name apart by where on the site it is', async () => {
        await addFollows('grace', { sourceId: 1 });
        world({ 'https://paper.example/blog/rss': rss('The Paper') });

        const [found] = await find('https://paper.example/blog/rss');

        expect(found?.add.name).toBe('The Paper (paper.example/blog/rss)');
        expect((await post('/api/settings/sources', found?.add ?? {})).status).toBe(201);
    });
});
