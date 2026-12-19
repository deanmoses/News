import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { type Day, type Moment, momentOf } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { parseFeed, taken } from '../../src/pipeline/feed';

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
    it('gives items that do not keep the text of the feed in memory', () => {
        setFlagsFromString('--expose-gc');
        const collectGarbage = runInNewContext('gc') as NodeJS.GCFunction;
        const megabytesUsed = (): number => {
            collectGarbage();
            const { heapUsed, external } = process.memoryUsage();
            return (heapUsed + external) / 1_000_000;
        };
        const images = Array.from(
            { length: 10 },
            (_unused, index) => `https://example.com/a-bridge-${String(index)}.jpg`,
        );
        const before = megabytesUsed();

        const held = images.map((image) => {
            const body = `<img src="${image}">${'A bridge. '.repeat(200_000)}`;
            return parseFeed(rss(item({ rest: `<content:encoded><![CDATA[${body}]]></content:encoded>` })), NOW);
        });
        const kept = megabytesUsed() - before;

        expect(held.flat().map(({ imageUrl }) => imageUrl)).toStrictEqual(images);
        // The ten feeds are 20 MB.
        expect(kept).toBeLessThan(5);
    });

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
                guid: null,
                title: 'Bridges & canals',
                link: 'https://example.com/a',
                summary: 'It opens in May .',
                publishedOn: '2001-06-15',
                imageUrl: null,
                authors: [],
                categories: [],
                durationSeconds: null,
            },
        ]);
    });

    it.each([
        ['a?utm_source=rss&#038;utm_medium=rss', 'a'],
        ['a?x=1&amp;utm_source=rss&amp;y=%20b+c#part', 'a?x=1&y=%20b+c#part'],
        ['a?UTM_Source=rss#part', 'a#part'],
        ['a?x=utm_source#?utm_source=rss', 'a?x=utm_source#?utm_source=rss'],
    ])('takes what tracks a reader off the link %s, and nothing else', (link, expected) => {
        const [first] = parseFeed(rss(item({ link: `https://example.com/${link}` })), NOW);

        expect(first?.link).toBe(`https://example.com/${expected}`);
    });

    it('takes the guid that each item has to itself', () => {
        const called = (link: string, guid: string) =>
            item({ link: `https://example.com/${link}`, rest: `<guid isPermaLink="false">${guid}</guid>` });
        const xml = rss(
            called('a', ' <![CDATA[ep-1]]> ') + called('b', 'same') + called('c', 'same') + called('d', ' '),
        );

        expect(parseFeed(xml, NOW).map(({ guid }) => guid)).toStrictEqual(['ep-1', null, null, null]);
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

    it('keeps what is from the last sixty days, newest first', () => {
        const on = (path: string, date: string) => item({ link: `https://example.com/${path}`, date });
        const xml = rss(
            on('old', 'Tue, 01 May 2001 10:00:00 GMT') +
                on('first', 'Thu, 03 May 2001 10:00:00 GMT') +
                on('last', 'Sat, 30 Jun 2001 10:00:00 GMT') +
                on('middle', 'Fri, 15 Jun 2001 10:00:00 GMT'),
        );

        expect(parseFeed(xml, NOW).map(({ link }) => link.split('/').at(-1))).toStrictEqual([
            'last',
            'middle',
            'first',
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

        expect(() => parseFeed(unreadable, NOW)).toThrow("None of the feed's 2 stories");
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
            <id>tag:example.com,2001:a</id>
            <title type="html">A &amp;amp; B</title>
            <link rel="self" href="https://example.com/self"/>
            <link rel="alternate" href="https://example.com/a"/>
            <updated>2001-06-15T23:30:00-08:00</updated>
            <content type="html">&lt;p&gt;It opens.&lt;/p&gt;&lt;img src="https://example.com/i.jpg"&gt;</content>
        </entry>`);

        expect(parseFeed(xml, NOW)).toStrictEqual([
            {
                guid: 'tag:example.com,2001:a',
                title: 'A & B',
                link: 'https://example.com/a',
                summary: 'It opens.',
                publishedOn: '2001-06-15',
                imageUrl: 'https://example.com/i.jpg',
                authors: [],
                categories: [],
                durationSeconds: null,
            },
        ]);
    });

    function video(description: string, link = 'https://example.com/watch'): string {
        return atom(`<entry>
            <title>A video</title>
            <link rel="alternate" href="${link}"/>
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

    it('leaves out a YouTube Short, and keeps a full video', () => {
        const description = 'How the long bridge was built, and why it took so long.';

        expect(parseFeed(video(description, 'https://www.youtube.com/shorts/abc123'), NOW)).toStrictEqual([]);
        expect(parseFeed(video(description, 'https://www.youtube.com/watch?v=abc123'), NOW)).toHaveLength(1);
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

describe('what else a feed says of an item', () => {
    const said = (rest: string) => {
        const [first] = parseFeed(rss(item({ rest })), NOW);
        return { authors: first?.authors, categories: first?.categories, durationSeconds: first?.durationSeconds };
    };

    it('is nothing when the feed says nothing', () => {
        expect(said('')).toStrictEqual({ authors: [], categories: [], durationSeconds: null });
    });

    it.each([
        ['<dc:creator>Ada Lovelace</dc:creator>', ['Ada Lovelace']],
        ['<dc:creator><![CDATA[By Ada Lovelace and Grace Hopper]]></dc:creator>', ['Ada Lovelace', 'Grace Hopper']],
        [
            '<dc:creator>Ada Lovelace</dc:creator><dc:creator>Grace Hopper</dc:creator>',
            ['Ada Lovelace', 'Grace Hopper'],
        ],
        ['<author>ada@example.com (Ada Lovelace)</author>', ['Ada Lovelace']],
        ['<author>ada@example.com</author>', []],
        ['<dc:creator>Ada Lovelace, Paper</dc:creator>', ['Ada Lovelace']],
        ['<dc:creator>Ada Lovelace, PhD &amp; ada lovelace</dc:creator>', ['Ada Lovelace, PhD', 'ada lovelace']],
        ['<dc:creator>Grace Hopper</dc:creator><author>desk@example.com (The Desk)</author>', ['Grace Hopper']],
        ['<dc:creator> </dc:creator><author>ada@example.com (Ada Lovelace)</author>', ['Ada Lovelace']],
    ])('names the people an article is by: %s', (rest, authors) => {
        expect(said(rest).authors).toStrictEqual(authors);
    });

    it('lists its categories and then its keywords, each once, as the feed spells them', () => {
        const rest = `<category><![CDATA[Bridges &amp; canals]]></category><category>Uncategorized</category>
            <category domain="https://example.com/tags">Engineering</category><category> </category>
            <itunes:keywords>locks, engineering,  Tolls</itunes:keywords>
            <media:group><media:keywords>tolls,weirs</media:keywords></media:group>`;

        expect(said(rest).categories).toStrictEqual(['Bridges & canals', 'Engineering', 'locks', 'Tolls', 'weirs']);
    });

    it('keeps the first dozen of them, which leaves out the words a feed is stuffed with', () => {
        const stuffed = Array.from({ length: 30 }, (_unused, index) => `word ${String(index)}`).join(',');

        const { categories } = said(`<itunes:keywords>${stuffed}</itunes:keywords><category>Locks</category>`);

        expect(categories).toHaveLength(12);
        expect(categories?.[0]).toBe('Locks');
    });

    it.each([
        ['3624', 3624],
        ['01:00:24', 3624],
        ['1:00:24', 3624],
        ['60:24', 3624],
        ['3624.4', 3624],
        ['0', null],
        ['about an hour', null],
        ['', null],
    ])('reads how long an episode runs from %j', (duration, seconds) => {
        expect(said(`<itunes:duration>${duration}</itunes:duration>`).durationSeconds).toBe(seconds);
    });

    it('reads them of an Atom entry too', () => {
        const xml = atom(`<title>Paper</title><entry><title>A bridge</title><link href="https://example.com/a"/>
            <published>2001-06-15T10:00:00Z</published>
            <author><name>Ada Lovelace</name><email>ada@example.com</email></author><author><name>Paper</name></author>
            <category term="bridges" label="Bridges"/><category term="canals"/></entry>`);

        expect(parseFeed(xml, NOW)).toMatchObject([
            { authors: ['Ada Lovelace'], categories: ['Bridges', 'canals'], durationSeconds: null },
        ]);
    });

    it('takes an Atom entry that names nobody to be by whom its feed names', () => {
        const entry = (title: string, rest: string) =>
            `<entry><title>${title}</title><link href="https://example.com/${title}"/>
            <published>2001-06-15T10:00:00Z</published>${rest}</entry>`;
        const xml = atom(`<title>Paper</title><author><name>Ada Lovelace</name></author>
            ${entry('one', '')}${entry('two', '<author><name>Grace Hopper</name></author>')}`);

        expect(parseFeed(xml, NOW).map(({ authors }) => authors)).toStrictEqual([['Ada Lovelace'], ['Grace Hopper']]);
    });
});

describe(taken, () => {
    const YESTERDAY = momentOf(new Date('2001-06-30T12:00:00Z'));

    /** As many stories as `count` on a day. */
    function on(day: string, count: number): { publishedOn: Day }[] {
        return Array.from({ length: count }, () => ({ publishedOn: day as Day }));
    }

    it.each<{ name: string; items: { publishedOn: Day }[]; lastRead: Moment | null; count: number }>([
        { name: 'the first twelve of a new feed', items: on('2001-07-01', 20), lastRead: null, count: 12 },
        { name: 'all of a new feed with fewer', items: on('2001-07-01', 3), lastRead: null, count: 3 },
        { name: 'all a busy feed has had since', items: on('2001-07-01', 20), lastRead: YESTERDAY, count: 20 },
        {
            name: 'those of the day before it was read too, and no older ones',
            items: [...on('2001-07-01', 10), ...on('2001-06-29', 8), ...on('2001-06-28', 9)],
            lastRead: YESTERDAY,
            count: 18,
        },
        {
            name: 'twelve at least, since one may come late',
            items: [...on('2001-07-01', 2), ...on('2001-05-28', 20)],
            lastRead: YESTERDAY,
            count: 12,
        },
        { name: 'fifty at most', items: on('2001-07-01', 80), lastRead: YESTERDAY, count: 50 },
        {
            name: 'twelve of one not read for long',
            items: on('2001-07-01', 20),
            lastRead: momentOf(new Date('2001-06-20T12:00:00Z')),
            count: 12,
        },
    ])('takes $name', ({ items, lastRead, count }) => {
        expect(taken(items, lastRead, NOW)).toBe(count);
    });
});
