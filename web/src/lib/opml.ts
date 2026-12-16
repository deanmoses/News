import type { SharedSource, SourceKind } from '@news/shared';
import { KINDS } from '#lib/kinds.ts';
import { feedNames } from '#lib/sources.ts';

// The sources a user follows as an OPML file, which other feed readers and podcast apps import. It is made here from what
// the sources page already holds, so nothing more is asked of the Worker.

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
            feedNames(source).map(({ name, feedUrl }) => {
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
