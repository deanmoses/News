import { type SharedSource, type SourceKind, titleOf } from '@news/shared';
import { KINDS } from '#lib/kinds.ts';

// OPML files, in which feed readers and podcast apps give one another the feeds a person follows. The one of what a user
// follows here is made from what the sources page already holds, so nothing more is asked of the Worker.

const TYPE = 'text/x-opml';

/** A file of sources, as `saveFile()` takes it. */
export interface SourcesFile {
    name: string;
    text: string;
}

/**
 * The file of `sources`, an entry for each feed. With a `kind` it holds only those of that kind, in one list. Otherwise
 * each kind has a folder, which feed readers keep and podcast apps look through.
 */
export function sourcesFile(sources: readonly SharedSource[], kind: SourceKind | null, now = new Date()): SourcesFile {
    const body =
        kind === null
            ? KINDS.flatMap((each) => {
                  const entries = entriesOf(sources, each.kind);
                  const open = `<outline text="${each.label}" title="${each.label}">`;
                  return entries.length === 0 ? [] : [open, ...entries.map((entry) => `  ${entry}`), '</outline>'];
              })
            : entriesOf(sources, kind);
    const lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<opml version="2.0">',
        '  <head>',
        '    <title>Mo News</title>',
        `    <dateCreated>${now.toUTCString()}</dateCreated>`,
        '  </head>',
        '  <body>',
        ...body.map((line) => `    ${line}`),
        '  </body>',
        '</opml>',
        '',
    ];
    const label = KINDS.find((each) => each.kind === kind)?.label ?? 'Sources';
    return { name: `Mo News ${label}.opml`, text: lines.join('\n') };
}

function entriesOf(sources: readonly SharedSource[], kind: SourceKind): string[] {
    return sources
        .filter((source) => source.kind === kind)
        .flatMap((source) =>
            source.feedUrls.map((feedUrl) => {
                const name = titleOf(source);
                // Some apps read a feed's name from `title` and others from `text`.
                const site = source.site === null ? '' : ` htmlUrl="${escaped(source.site)}"`;
                const named = `text="${escaped(name)}" title="${escaped(name)}"`;
                return `<outline type="rss" ${named} xmlUrl="${escaped(feedUrl)}"${site}/>`;
            }),
        );
}

function escaped(text: string): string {
    return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

/**
 * Gives the user the file. Call it straight from a press, or the share sheet is refused.
 *
 * A browser downloads it. The app on an iPhone's or iPad's Home Screen opens the share sheet instead, since a download there
 * fills the screen and leaves no way back (https://bugs.webkit.org/show_bug.cgi?id=290847).
 */
export async function saveFile({ name, text }: SourcesFile): Promise<void> {
    const file = new File([text], name, { type: TYPE });
    if (isOnHomeScreen() && navigator.canShare({ files: [file] })) {
        try {
            await navigator.share({ files: [file] });
        } catch (error) {
            // Closing the share sheet is no failure.
            if (!(error instanceof DOMException && error.name === 'AbortError')) {
                throw error;
            }
        }
        return;
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    // Safari reads the file only after the click is over.
    setTimeout(() => {
        URL.revokeObjectURL(url);
    }, 60_000);
}

/** Whether this is the app on an iPhone's or iPad's Home Screen. Only they have `standalone`. */
function isOnHomeScreen(): boolean {
    return 'standalone' in navigator && navigator.standalone === true;
}

/** A feed in a file. */
export interface FeedEntry {
    /** What the file calls it, or its address when it has no name. */
    name: string;
    feedUrl: string;
}

/**
 * The feeds in an OPML file, each address once, whatever folders they are in. Throws what to tell the user when it is no such
 * file.
 */
export function feedsIn(text: string): FeedEntry[] {
    const file = parsed(text) ?? parsed(text.replaceAll(/&(?!#?\w+;)/gv, '&amp;'));
    if (file?.documentElement.localName.toLowerCase() !== 'opml') {
        throw new Error("That isn't an OPML file.");
    }
    const entries = [...file.querySelectorAll('outline')].flatMap((outline) => {
        // Some apps write `xmlurl`.
        const said = new Map([...outline.attributes].map(({ name, value }) => [name.toLowerCase(), value.trim()]));
        const feedUrl = said.get('xmlurl') ?? '';
        const name = [said.get('title'), said.get('text')].find((each) => each !== undefined && each !== '');
        return feedUrl === '' ? [] : [{ name: name ?? feedUrl, feedUrl }];
    });
    if (entries.length === 0) {
        throw new Error('That file has no feeds in it.');
    }
    return [...new Map(entries.map((entry) => [entry.feedUrl, entry])).values()];
}

/** The text as XML, or null when it is not. Some apps leave the `&` in an address as it is, which is not. */
function parsed(text: string): Document | null {
    const file = new DOMParser().parseFromString(text.trim(), 'text/xml');
    return file.querySelector('parsererror') === null ? file : null;
}
