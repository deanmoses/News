// @vitest-environment happy-dom
import type { SharedSource } from '@news/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedsIn, saveFile, sourcesFile } from './opml.ts';

const NOW = new Date('2001-06-15T12:00:00Z');

function source(changes: Partial<SharedSource>): SharedSource {
    return {
        name: 'Canal Weekly',
        section: null,
        kind: 'read',
        description: 'Slow boats',
        site: 'https://canal.example',
        icon: null,
        following: true,
        priority: 'favorite',
        feedUrls: ['https://canal.example/feed'],
        followedBy: ['grace'],
        ...changes,
    };
}

const SHOW = source({ name: 'Lock Talk', kind: 'listen', site: null, feedUrls: ['https://lock.example/rss'] });

/** The outlines of a file, each with its attributes and the text of the folder it is in. */
function outlines(text: string): { folder: string | null; [name: string]: string | null }[] {
    const file = new DOMParser().parseFromString(text, 'text/xml');
    return [...file.querySelectorAll('outline')]
        .filter((outline) => outline.hasAttribute('xmlUrl'))
        .map((outline) => ({
            folder: outline.parentElement?.getAttribute('text') ?? null,
            ...Object.fromEntries([...outline.attributes].map(({ name, value }) => [name, value])),
        }));
}

describe(sourcesFile, () => {
    it('is an OPML file with a folder for each kind that has a source, and nothing the user thinks or others follow', () => {
        expect(sourcesFile([SHOW, source({})], null, NOW)).toStrictEqual({
            name: 'Mo News Sources.opml',
            text: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>Mo News</title>
    <dateCreated>Fri, 15 Jun 2001 12:00:00 GMT</dateCreated>
  </head>
  <body>
    <outline text="Articles" title="Articles">
      <outline type="rss" text="Canal Weekly" title="Canal Weekly" xmlUrl="https://canal.example/feed" htmlUrl="https://canal.example"/>
    </outline>
    <outline text="Podcasts" title="Podcasts">
      <outline type="rss" text="Lock Talk" title="Lock Talk" xmlUrl="https://lock.example/rss"/>
    </outline>
  </body>
</opml>
`,
        });
    });

    it('holds one kind alone, in no folder', () => {
        const { name, text } = sourcesFile([SHOW, source({})], 'listen', NOW);

        expect(name).toBe('Mo News Podcasts.opml');
        expect(outlines(text).map(({ folder, title }) => [folder, title])).toStrictEqual([[null, 'Lock Talk']]);
    });

    it('names each section of a publication apart', () => {
        const feedUrls = ['https://canal.example/tea/rss.xml', 'https://canal.example/boats/rss.xml'] as const;
        const { text } = sourcesFile(
            [
                source({ section: 'Tea', feedUrls: [feedUrls[0]] }),
                source({ section: 'Boats', feedUrls: [feedUrls[1]] }),
            ],
            null,
            NOW,
        );

        expect(outlines(text).map(({ title, xmlUrl }) => [title, xmlUrl])).toStrictEqual([
            ['Canal Weekly: Tea', feedUrls[0]],
            ['Canal Weekly: Boats', feedUrls[1]],
        ]);
    });

    it('escapes what XML would misread', () => {
        const feedUrl = 'https://canal.example/feed?a=1&b=2';
        const { text } = sourcesFile([source({ name: 'Locks & "Weirs" <now>', feedUrls: [feedUrl] })], null, NOW);

        expect(text).toContain('text="Locks &amp; &quot;Weirs&quot; &lt;now&gt;"');
        expect(text).toContain('xmlUrl="https://canal.example/feed?a=1&amp;b=2"');
    });
});

describe(feedsIn, () => {
    it('finds each feed once, in whatever folders, named as the file has it', () => {
        const text = `
            <opml version="1.0"><body>
                <outline text="Boats"><outline text="Deeper">
                    <outline title="Canal Weekly" text="Canal" xmlUrl=" https://canal.example/feed?a=1&amp;b=2 "/>
                </outline></outline>
                <outline text="Lock Talk" title="" xmlurl="https://lock.example/rss"/>
                <outline text="Lock Talk again" xmlUrl="https://lock.example/rss"/>
                <outline xmlUrl="https://weir.example/rss"/>
                <outline text="No feed" htmlUrl="https://no.example"/>
            </body></opml>`;

        expect(feedsIn(text)).toStrictEqual([
            { name: 'Canal Weekly', feedUrl: 'https://canal.example/feed?a=1&b=2' },
            { name: 'Lock Talk again', feedUrl: 'https://lock.example/rss' },
            { name: 'https://weir.example/rss', feedUrl: 'https://weir.example/rss' },
        ]);
    });

    it('reads back every feed of a file made here', () => {
        const feedUrls = ['https://canal.example/tea/rss.xml', 'https://canal.example/boats/rss.xml?a=1&b=2'];
        const { text } = sourcesFile(
            [source({ name: 'Locks & <Weirs>', section: 'Tea & Cake', feedUrls }), SHOW],
            null,
            NOW,
        );

        expect(feedsIn(text)).toStrictEqual([
            { name: 'Locks & <Weirs>: Tea & Cake', feedUrl: feedUrls[0] },
            { name: 'Locks & <Weirs>: Tea & Cake', feedUrl: feedUrls[1] },
            { name: 'Lock Talk', feedUrl: 'https://lock.example/rss' },
        ]);
    });

    it.each([
        { what: 'a file of something else', text: 'Dear Ada,', says: "That isn't an OPML file." },
        { what: 'a web page', text: '<html><body/></html>', says: "That isn't an OPML file." },
        { what: 'one with no feeds', text: '<opml><body/></opml>', says: 'That file has no feeds in it.' },
    ])('says what is wrong with $what', ({ text, says }) => {
        expect(() => feedsIn(text)).toThrow(says);
    });
});

describe(saveFile, () => {
    const FILE = { name: 'Mo News Sources.opml', text: '<opml/>' };

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    function onHomeScreen(share: (data: ShareData) => Promise<void>): void {
        vi.stubGlobal('navigator', { standalone: true, canShare: () => true, share });
    }

    it('downloads it in a browser', async () => {
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();

        await saveFile(FILE);

        expect(click.mock.contexts).toMatchObject([{ download: FILE.name }]);
    });

    it('shares it from the Home Screen, where a download has no way back', async () => {
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();
        const share = vi
            .fn<(data: ShareData) => Promise<void>>()
            .mockRejectedValue(new DOMException('Closed', 'AbortError'));
        onHomeScreen(share);

        await saveFile(FILE);

        expect(share).toHaveBeenCalledExactlyOnceWith({ files: [expect.objectContaining({ name: FILE.name })] });
        expect(click).not.toHaveBeenCalled();
    });
});
