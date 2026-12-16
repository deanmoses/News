// @vitest-environment happy-dom
import type { SharedSource } from '@news/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveFile, sourcesFile } from './opml.ts';

const NOW = new Date('2001-06-15T12:00:00Z');

function source(changes: Partial<SharedSource>): SharedSource {
    return {
        name: 'Canal Weekly',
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

    it('has an entry for each feed of a source, named by its section', () => {
        const feedUrls = ['https://canal.example/tea/rss.xml', 'https://canal.example/boats/rss.xml'];
        const { text } = sourcesFile([source({ feedUrls })], null, NOW);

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
