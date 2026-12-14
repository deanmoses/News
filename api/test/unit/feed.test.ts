import { describe, expect, it, vi } from 'vitest';
import { fetchFeed, itemId, parseFeed } from '../../src/pipeline/feed';
import { userAgent } from '../../src/pipeline/http';

const NOW = new Date('2001-07-01T12:00:00Z');

function rss(items: string, channel = ''): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/"
     xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel><title>Paper</title>${channel}${items}</channel></rss>`;
}

function item(parts: { title?: string; link?: string; date?: string; rest?: string }): string {
    const {
        title = 'A bridge',
        link = 'https://example.com/a',
        date = 'Fri, 15 Jun 2001 10:00:00 GMT',
        rest = '',
    } = parts;
    return `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate>${rest}</item>`;
}

function atom(entries: string): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">${entries}</feed>`;
}

describe(parseFeed, () => {
    it('reads an RSS item as plain text', () => {
        const xml = rss(
            item({
                title: 'Bridges &amp; canals',
                link: '\n  https://example.com/a  \n',
                rest: '<description><![CDATA[<p>It opens&nbsp;in <b>May</b>.</p>]]></description>',
            }),
        );

        expect(parseFeed(xml, NOW)).toStrictEqual([
            {
                title: 'Bridges & canals',
                link: 'https://example.com/a',
                summary: 'It opens in May .',
                publishedOn: '2001-06-15',
                imageUrl: null,
            },
        ]);
    });

    it('allows space before the XML declaration', () => {
        expect(parseFeed(`\n\n  ${rss(item({}))}`, NOW)).toHaveLength(1);
    });

    it('decodes the numeric entity WordPress puts in a link', () => {
        const [first] = parseFeed(rss(item({ link: 'https://example.com/a?x=1&#038;y=2' })), NOW);

        expect(first?.link).toBe('https://example.com/a?x=1&y=2');
    });

    it.each([
        { footer: 'The post <a href="/a">A bridge</a> appeared first on <a href="/">Paper</a>.' },
        { footer: 'The post A bridge first appeared on Paper.' },
    ])('cuts the footer "$footer"', ({ footer }) => {
        const xml = rss(item({ rest: `<description><![CDATA[<p>It opens.</p><p>${footer}</p>]]></description>` }));

        expect(parseFeed(xml, NOW)[0]?.summary).toBe('It opens.');
    });

    it('cuts a long summary at a word', () => {
        const xml = rss(item({ rest: `<description>${'word '.repeat(100)}</description>` }));

        const summary = parseFeed(xml, NOW)[0]?.summary ?? '';

        expect(summary).toHaveLength(320);
        expect(summary.endsWith(' word…')).toBe(true);
    });

    it("gives the day in the feed's own time zone", () => {
        const days = parseFeed(
            rss(
                item({ link: 'https://example.com/a', date: 'Fri, 15 Jun 2001 23:30:00 -0800' }) +
                    item({ link: 'https://example.com/b', date: 'Sat, 16 Jun 2001 01:30:00 +0900' }) +
                    item({ link: 'https://example.com/c', date: 'Fri, 15 Jun 2001 23:30:00 PST' }) +
                    item({ link: 'https://example.com/d', date: '2001-06-15T23:30:00' }),
            ),
            NOW,
        ).map(({ link, publishedOn }) => [link.at(-1), publishedOn]);

        expect(Object.fromEntries(days)).toStrictEqual({
            a: '2001-06-15',
            b: '2001-06-16',
            c: '2001-06-15',
            d: '2001-06-15',
        });
    });

    it('keeps the newest twelve of the last sixty days, newest first', () => {
        const days = Array.from({ length: 20 }, (_unused, index) => index + 1);
        const xml = rss(
            item({ link: 'https://example.com/old', date: 'Tue, 01 May 2001 10:00:00 GMT' }) +
                days
                    .map((day) =>
                        item({
                            link: `https://example.com/${String(day)}`,
                            date: `${String(day)} Jun 2001 10:00:00 GMT`,
                        }),
                    )
                    .join(''),
        );

        expect(parseFeed(xml, NOW).map(({ link }) => link.split('/').at(-1))).toStrictEqual([
            '20',
            '19',
            '18',
            '17',
            '16',
            '15',
            '14',
            '13',
            '12',
            '11',
            '10',
            '9',
        ]);
    });

    it.each([
        { name: 'no title', xml: item({ title: ' ' }) },
        { name: 'no date', xml: item({ date: '' }) },
        { name: 'a date that is not one', xml: item({ date: 'yesterday' }) },
        { name: 'no link', xml: item({ link: '' }) },
        { name: 'a link that is not a web address', xml: item({ link: 'mailto:a@example.com' }) },
    ])('leaves out an item with $name', ({ xml }) => {
        expect(parseFeed(rss(xml + item({ link: 'https://example.com/whole' })), NOW)).toMatchObject([
            { link: 'https://example.com/whole' },
        ]);
    });

    it('refuses a feed none of whose items it can read, which is not a feed with nothing new', () => {
        const unreadable = rss(item({ date: 'yesterday' }) + item({ date: 'the day before' }));
        const old = rss(item({ date: 'Tue, 01 May 2001 10:00:00 GMT' }));

        expect(() => parseFeed(unreadable, NOW)).toThrow("None of the feed's 2 items");
        expect(parseFeed(old, NOW)).toStrictEqual([]);
        expect(parseFeed(rss(''), NOW)).toStrictEqual([]);
    });

    it.each([
        {
            name: 'Media RSS content marked as an image',
            rest: '<media:content url="https://example.com/i.jpg" medium="image" type="image/jpeg"/>',
            imageUrl: 'https://example.com/i.jpg',
        },
        {
            name: 'a thumbnail over content that is the audio',
            rest: '<media:content url="https://example.com/e.mp3" type="audio/mpeg"/><media:thumbnail url="https://example.com/t.jpg"/>',
            imageUrl: 'https://example.com/t.jpg',
        },
        {
            name: 'an image enclosure',
            rest: '<enclosure url="https://example.com/e.png" type="image/png"/>',
            imageUrl: 'https://example.com/e.png',
        },
        {
            name: 'the first image in the body',
            rest: '<content:encoded><![CDATA[<p>Text</p><img class="x" src="https://example.com/b.jpg?a=1&amp;b=2">]]></content:encoded>',
            imageUrl: 'https://example.com/b.jpg?a=1&b=2',
        },
        { name: 'nothing when the address is not a web one', rest: '<media:thumbnail url="/t.jpg"/>', imageUrl: null },
    ])('takes $name', ({ rest, imageUrl }) => {
        expect(parseFeed(rss(item({ rest })), NOW)[0]?.imageUrl).toBe(imageUrl);
    });

    it('gives each podcast episode its audio file when the feed links every one to the show', () => {
        const episode = (file: string): string =>
            item({
                link: 'https://example.com/show',
                rest: `<enclosure url="https://example.com/${file}" type="audio/mpeg"/>`,
            });
        const xml = rss(
            episode('1.mp3') +
                episode('2.mp3') +
                item({ link: '', rest: '<enclosure url="https://example.com/3.mp3" type="audio/mpeg"/>' }) +
                item({
                    link: 'https://example.com/own',
                    rest: '<enclosure url="https://example.com/4.mp3" type="audio/mpeg"/>',
                }),
            '<itunes:image href="https://example.com/show.jpg"/>',
        );

        const items = parseFeed(xml, NOW);

        expect(items.map(({ link }) => link).toSorted()).toStrictEqual([
            'https://example.com/1.mp3',
            'https://example.com/2.mp3',
            'https://example.com/3.mp3',
            'https://example.com/own',
        ]);
        expect(new Set(items.map(({ imageUrl }) => imageUrl))).toStrictEqual(new Set(['https://example.com/show.jpg']));
    });

    it('reads an Atom entry, taking its alternate link and its updated date when it has no published one', () => {
        const xml = atom(`<entry>
            <title type="html">A &amp;amp; B</title>
            <link rel="self" href="https://example.com/self"/>
            <link rel="alternate" href="https://example.com/a"/>
            <updated>2001-06-15T23:30:00-08:00</updated>
            <content type="html">&lt;p&gt;It opens.&lt;/p&gt;&lt;img src="https://example.com/i.jpg"&gt;</content>
        </entry>`);

        expect(parseFeed(xml, NOW)).toStrictEqual([
            {
                title: 'A & B',
                link: 'https://example.com/a',
                summary: 'It opens.',
                publishedOn: '2001-06-15',
                imageUrl: 'https://example.com/i.jpg',
            },
        ]);
    });

    function video(description: string): string {
        return atom(`<entry>
            <title>A video</title>
            <link rel="alternate" href="https://example.com/watch"/>
            <published>2001-06-15T10:00:00+00:00</published>
            <media:group>
                <media:content url="https://example.com/player" type="application/x-shockwave-flash"/>
                <media:thumbnail url="https://example.com/thumb.jpg"/>
                <media:description>${description}</media:description>
            </media:group>
        </entry>`);
    }

    it("takes a video's thumbnail, not its player, and its description up to the standing links", () => {
        const [first] = parseFeed(
            video(
                'How the long bridge was built, and why it took so long.\n\nSubscribe: https://example.com/sub\nMore words',
            ),
            NOW,
        );

        expect(first).toMatchObject({
            summary: 'How the long bridge was built, and why it took so long.',
            imageUrl: 'https://example.com/thumb.jpg',
        });
    });

    it('shows no summary when little of a video description is left', () => {
        expect(parseFeed(video('New video!\nhttps://example.com/sub'), NOW)[0]?.summary).toBe('');
    });

    it('refuses text with no XML in it', () => {
        expect(() => parseFeed('Forbidden', NOW)).toThrow('Not a feed');
    });

    it('refuses a web page answered in place of the feed', () => {
        const page = '<!DOCTYPE html><html><head><title>Moved</title></head><body><p>Moved.</p></body></html>';

        expect(() => parseFeed(page, NOW)).toThrow('Not a feed: its root is <html>');
    });

    it('reads an RSS 1.0 feed, whose items sit beside the channel', () => {
        const xml = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">
            <channel><title>Paper</title></channel>${item({})}</rdf:RDF>`;

        expect(parseFeed(xml, NOW)).toMatchObject([{ link: 'https://example.com/a' }]);
    });
});

describe(itemId, () => {
    it("is the first ten hex digits of the link's SHA-1", async () => {
        await expect(itemId('https://example.com/a')).resolves.toBe('c4ed1c218d');
    });
});

describe(fetchFeed, () => {
    it('says what it is and decodes the encoding the feed declares', async () => {
        const body = Uint8Array.from([
            ...new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-1"?><t>caf'),
            0xe9,
        ]);
        const fetcher = vi.fn<typeof fetch>(async () => new Response(body));
        vi.stubGlobal('fetch', fetcher);

        const fetched = await fetchFeed('https://example.com/feed', userAgent('https://reader.example'));

        expect(fetched?.xml.endsWith('café')).toBe(true);
        expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('User-Agent')).toBe(
            'NewsReader/1.0 (a personal feed reader; +https://reader.example)',
        );
    });

    it('throws when the site refuses', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn<typeof fetch>(async () => new Response('Forbidden', { status: 403 })),
        );

        await expect(fetchFeed('https://example.com/feed', 'agent')).rejects.toThrow('HTTP 403');
    });

    it('asks only for a copy newer than the one it names, and answers null when there is none', async () => {
        const known = { etag: '"one"', lastModified: 'Fri, 15 Jun 2001 10:00:00 GMT' };
        const fetcher = vi.fn<typeof fetch>(async (input, init) => {
            const asked = new Request(input, init).headers;
            return asked.get('If-None-Match') === '"one"' && asked.get('If-Modified-Since') === known.lastModified
                ? new Response(null, { status: 304 })
                : new Response('<rss/>', { headers: { etag: '"one"', 'Last-Modified': known.lastModified } });
        });
        vi.stubGlobal('fetch', fetcher);

        await expect(fetchFeed('https://example.com/feed', 'agent')).resolves.toStrictEqual({
            xml: '<rss/>',
            validators: known,
        });
        await expect(fetchFeed('https://example.com/feed', 'agent', known)).resolves.toBeNull();
        await expect(
            fetchFeed('https://example.com/feed', 'agent', { etag: null, lastModified: null }),
        ).resolves.toMatchObject({ xml: '<rss/>' });
    });

    it('stops reading a feed that is too large', async () => {
        const megabyte = new Uint8Array(1_000_000);
        let sent = 0;
        const endless = new ReadableStream<Uint8Array>({
            pull(controller) {
                sent++;
                controller.enqueue(megabyte);
            },
        });
        vi.stubGlobal(
            'fetch',
            vi.fn<typeof fetch>(async () => new Response(endless)),
        );

        await expect(fetchFeed('https://example.com/feed', 'agent')).rejects.toThrow('Larger than 20 MB');
        expect(sent).toBeLessThan(25);
    });
});
