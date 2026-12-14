import { decodeHTML, decodeXML } from 'entities';
import { XMLParser } from 'fast-xml-parser';
// With its extension, as api/scripts/compare-feeds.ts runs this file in Node.
import { readBody } from './http.ts';

// Reads an RSS or Atom feed into the items worth keeping, as prototype/fetch.py does. Each oddity handled here is one a
// real feed showed the prototype; docs/pipeline.md lists them. Tag names are matched with the prefixes feeds
// conventionally give them (`media:`, `itunes:`, `content:`), not by namespace.

/** How many of a feed's newest items one run keeps. */
const MAX_PER_FEED = 12;
/** An item published longer ago than this is not collected. */
const MAX_AGE_DAYS = 60;
/** How long a feed gets to answer. */
const FETCH_TIMEOUT_MS = 25_000;
/** A feed larger than this is not read: four times the largest a source has had, and well within a Worker's memory. */
const MAX_FEED_BYTES = 20_000_000;

const TITLE_LENGTH = 200;
const SUMMARY_LENGTH = 320;
/** A video description shorter than this once its standing links are cut says nothing worth showing. */
const VIDEO_SUMMARY_MIN = 40;

/** One item of a feed, as the `item` table holds it. */
export interface FeedItem {
    title: string;
    /** Where it is read, watched or heard. For a podcast episode with no page of its own, the audio file. */
    link: string;
    /** Plain text, empty when the feed gave nothing worth showing. */
    summary: string;
    /** The day it was published where it was published, as `2001-06-15`. */
    publishedOn: string;
    imageUrl: string | null;
}

/** A parsed element: its attributes under `@_name`, its text under `#text`, each child tag as an array. */
type Element = Record<string, unknown>;

/** The key an element's CDATA sections are parsed under. */
const CDATA = '#cdata';

const parser = new XMLParser({
    ignoreAttributes: false,
    // Titles and dates stay text: "1984" is a title, not a number.
    parseTagValue: false,
    // Every tag is an array, so one entry and many read the same way.
    isArray: (_name, _path, _leaf, isAttribute) => !isAttribute,
    // Entities are decoded here instead, in text() and attribute(): the parser leaves some numeric ones as they are,
    // `&#038;` among them, which WordPress writes into every link with a query. CDATA is kept apart because its text
    // is already literal.
    processEntities: false,
    cdataPropName: CDATA,
});

function isElement(value: unknown): value is Element {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The children of `parent` named `name`, in order. */
function children(parent: unknown, name: string): unknown[] {
    const found = isElement(parent) ? parent[name] : undefined;
    return Array.isArray(found) ? found : [];
}

/** Every element named `name` anywhere under `parent`. */
function descendants(parent: unknown, name: string): unknown[] {
    if (!isElement(parent)) {
        return [];
    }
    return Object.entries(parent).flatMap(([key, value]) => {
        if (!Array.isArray(value)) {
            return [];
        }
        const elements: unknown[] = value;
        return key === name ? elements : elements.flatMap((child) => descendants(child, name));
    });
}

/** An element's own text, without its children's. */
function text(element: unknown): string {
    if (typeof element === 'string') {
        return decodeXML(element);
    }
    if (!isElement(element)) {
        return '';
    }
    const own = element['#text'];
    const sections = children(element, CDATA).filter((section) => typeof section === 'string');
    return [typeof own === 'string' ? decodeXML(own) : '', ...sections].join('');
}

/** The text of the first child named `name`, or undefined when there is none. */
function childText(parent: unknown, name: string): string | undefined {
    const [first] = children(parent, name);
    return first === undefined ? undefined : text(first);
}

function attribute(element: unknown, name: string): string | undefined {
    const value = isElement(element) ? element[`@_${name}`] : undefined;
    return typeof value === 'string' ? decodeXML(value) : undefined;
}

/** What WordPress ends a feed's summary with: "The post <title> appeared first on <site>.", or "first appeared on" */
const POST_FOOTER = /The post (?:(?!The post ).)* (?:appeared first|first appeared) on (?:(?!The post ).)*$/v;

/** `markup` as plain text on one line, without a WordPress footer, cut at a word to `length` characters. */
function clean(markup: string, length: number): string {
    const plain = decodeHTML(markup.replaceAll(/<[^<>]+>/gv, ' '))
        .replaceAll(/\s+/gv, ' ')
        .trim()
        .replace(POST_FOOTER, '')
        .trimEnd();
    const characters = Array.from(plain);
    if (characters.length <= length) {
        return plain;
    }
    const cut = characters.slice(0, length).join('');
    const lastSpace = cut.lastIndexOf(' ');
    return `${lastSpace === -1 ? cut : cut.slice(0, lastSpace)}…`;
}

/** Minutes east of UTC for the zone names RFC 2822 allows in a date. */
const ZONE_MINUTES: Record<string, number> = {
    EST: -300,
    EDT: -240,
    CST: -360,
    CDT: -300,
    MST: -420,
    MDT: -360,
    PST: -480,
    PDT: -420,
};

/** When a feed's date is, and the day it names in its own time zone. Null for text that is not a date. */
function published(raw = ''): { at: number; day: string } | null {
    const date = raw.trim();
    if (date === '') {
        return null;
    }
    const numeric = /(?<sign>[+\-])(?<hours>\d{2}):?(?<minutes>\d{2})$/v.exec(date)?.groups;
    const named = /(?:Z|[A-Z]{2,4})$/v.exec(date)?.[0];
    // A date with no zone is UTC, wherever this runs.
    const at = Date.parse(
        numeric === undefined && named === undefined ? `${date}${date.includes('T') ? 'Z' : ' GMT'}` : date,
    );
    if (Number.isNaN(at)) {
        return null;
    }
    const offset =
        numeric === undefined
            ? (ZONE_MINUTES[named ?? ''] ?? 0)
            : (numeric['sign'] === '-' ? -1 : 1) * (Number(numeric['hours']) * 60 + Number(numeric['minutes']));
    return { at, day: new Date(at + offset * 60_000).toISOString().slice(0, 10) };
}

/** A line of a video description that starts the channel's standing links and promotions. */
const BOILERPLATE =
    /https?:\/\/|w{3}\.|^\W*(?:links?|subscribe|patreon|follow|sponsor|support|join|sign up|get |check out|sources?|chapters?|timestamps?|music|credits|merch|00:00|0:00)\b/iv;

/** A YouTube description up to the channel's standing links, or nothing when too little is left to say anything. */
function videoSummary(description: string): string {
    const lines = description.split(/\r\n|\r|\n/v);
    const end = lines.findIndex((line) => BOILERPLATE.test(line));
    const summary = lines
        .slice(0, end === -1 ? lines.length : end)
        .map((line) => line.trim())
        .filter((line) => line !== '')
        .join(' ');
    return summary.length >= VIDEO_SUMMARY_MIN ? summary : '';
}

/** The image a feed gives an item: Media RSS, an image enclosure, the podcast's artwork, or the first in its body. */
function image(item: unknown, body: string): string | undefined {
    for (const tag of ['media:content', 'media:thumbnail']) {
        for (const media of descendants(item, tag)) {
            const url = attribute(media, 'url');
            const medium = attribute(media, 'medium');
            // A YouTube entry's media:content is the player, and a podcast's is the audio.
            const pictured = medium === undefined || medium === 'image' || tag === 'media:thumbnail';
            if (
                url !== undefined &&
                url !== '' &&
                pictured &&
                (attribute(media, 'type') ?? 'image').startsWith('image')
            ) {
                return url;
            }
        }
    }
    const enclosure = children(item, 'enclosure').find((each) => attribute(each, 'type')?.startsWith('image') === true);
    if (enclosure !== undefined) {
        return attribute(enclosure, 'url');
    }
    const artwork = attribute(children(item, 'itunes:image')[0], 'href');
    if (artwork !== undefined && artwork !== '') {
        return artwork;
    }
    const inBody = /<img[^>]+src=["'](?<src>[^"']+)/v.exec(body)?.groups?.['src'];
    return inBody === undefined ? undefined : decodeHTML(inBody);
}

/** An item before the checks every item must pass. */
interface Draft {
    title: string;
    link: string;
    summary: string;
    published: { at: number; day: string } | null;
    image: string | undefined;
}

function atomEntries(feed: unknown): Draft[] {
    return children(feed, 'entry').map((entry) => {
        const link = children(entry, 'link').find((each) => ['alternate', undefined].includes(attribute(each, 'rel')));
        const summary = childText(entry, 'summary') ?? '';
        const [video] = descendants(entry, 'media:description');
        // A YouTube entry has no content or summary, only the video's description.
        const body =
            (childText(entry, 'content') ?? '') || summary || (video === undefined ? '' : videoSummary(text(video)));
        return {
            title: clean(childText(entry, 'title') ?? '', TITLE_LENGTH),
            link: attribute(link, 'href') ?? '',
            summary: clean(summary || body, SUMMARY_LENGTH),
            published: published(childText(entry, 'published')) ?? published(childText(entry, 'updated')),
            image: image(entry, body),
        };
    });
}

function rssItems(root: unknown): Draft[] {
    const artwork = attribute(children(children(root, 'channel')[0], 'itunes:image')[0], 'href');
    const items = descendants(root, 'item').map((item) => {
        const description = childText(item, 'description') ?? '';
        const body = (childText(item, 'content:encoded') ?? '') || description;
        return {
            title: clean(childText(item, 'title') ?? '', TITLE_LENGTH),
            link: (childText(item, 'link') ?? '').trim(),
            summary: clean(description || body, SUMMARY_LENGTH),
            published: published(childText(item, 'pubDate')),
            image: image(item, body) ?? ((artwork ?? '') || undefined),
            audio: attribute(children(item, 'enclosure')[0], 'url'),
        };
    });
    // Many podcast feeds give no page per episode: no link, or the show's home page on every one. The audio file
    // gives each episode an address of its own, without which all but one episode per show would be lost.
    const timesLinked = Map.groupBy(items, (item) => item.link);
    return items.map(({ audio, ...item }) => {
        const shared = item.link === '' || (timesLinked.get(item.link)?.length ?? 0) > 1;
        return audio !== undefined && audio !== '' && shared ? { ...item, link: audio } : item;
    });
}

function isWebAddress(url: string | undefined): url is string {
    return url !== undefined && /^https?:\/\/./v.test(url);
}

/** A feed's items by the name of its root element, which says what kind of feed it is. */
function drafts(rootName: string, root: unknown): Draft[] {
    switch (rootName) {
        case 'feed': {
            return atomEntries(root);
        }
        case 'rss':
        case 'rdf:RDF': {
            return rssItems(root);
        }
        default: {
            // A page saying the feed has moved, or asking a browser to prove itself.
            throw new Error(`Not a feed: its root is <${rootName}>`);
        }
    }
}

/**
 * The feed's newest items from the last MAX_AGE_DAYS days, at most MAX_PER_FEED, newest first. An item without a title,
 * a web address or a date is left out. Throws when `xml` is not an RSS or Atom feed, and when it has items but none
 * with all three, so a feed this cannot read is a failure the run reports and not a source that went quiet.
 *
 * @param xml - The feed as text. Space before the XML declaration, which some feeds have, is allowed.
 * @param now - The moment of the run.
 */
export function parseFeed(xml: string, now: Date): FeedItem[] {
    const document: unknown = parser.parse(xml.trim());
    const [rootName, [root]] = Object.entries(isElement(document) ? document : {}).find(
        (entry): entry is [string, unknown[]] => !entry[0].startsWith('?') && Array.isArray(entry[1]),
    ) ?? ['', []];
    if (root === undefined) {
        throw new Error('Not a feed: no XML element');
    }

    const all = drafts(rootName, root);
    const readable = all.flatMap((draft) =>
        draft.published !== null && draft.title !== '' && isWebAddress(draft.link)
            ? [{ ...draft, published: draft.published }]
            : [],
    );
    if (all.length > 0 && readable.length === 0) {
        throw new Error(`None of the feed's ${String(all.length)} items has a title, a web address and a date`);
    }

    const cutoff = now.getTime() - MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
    return readable
        .filter((draft) => draft.published.at >= cutoff)
        .toSorted((a, b) => b.published.at - a.published.at)
        .slice(0, MAX_PER_FEED)
        .map((draft) => ({
            title: draft.title,
            link: draft.link,
            summary: draft.summary,
            publishedOn: draft.published.day,
            imageUrl: isWebAddress(draft.image) ? draft.image : null,
        }));
}

/** An item's id: the first ten hex digits of the SHA-1 of its link, as the prototype made them. */
export async function itemId(link: string): Promise<string> {
    const hash = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(link));
    const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return hex.slice(0, 10);
}

/** What a site gives a copy of a feed to tell it from the next: its `ETag` and `Last-Modified` headers, as sent. */
export interface Validators {
    etag: string | null;
    lastModified: string | null;
}

/**
 * Fetches a feed as text, in the encoding it declares. Throws when the site does not answer with the feed; a site that
 * refuses automated requests is left alone. Throws too for a feed larger than MAX_FEED_BYTES, so that one cannot take the
 * whole run's memory.
 *
 * @param known - The validators of the copy already collected. The site is asked only for a newer one.
 * @returns The feed and its validators, or null when the site says the copy already collected is still the feed.
 */
export async function fetchFeed(
    url: string,
    agent: string,
    known?: Validators,
): Promise<{ xml: string; validators: Validators } | null> {
    const headers = new Headers({
        'User-Agent': agent,
        accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8',
    });
    if (typeof known?.etag === 'string') {
        headers.set('If-None-Match', known.etag);
    }
    if (typeof known?.lastModified === 'string') {
        headers.set('If-Modified-Since', known.lastModified);
    }
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (response.status === 304) {
        await response.body?.cancel();
        return null;
    }
    if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`HTTP ${String(response.status)}`);
    }
    const { bytes, complete } = await readBody(response, MAX_FEED_BYTES);
    if (!complete) {
        throw new Error(`Larger than ${String(MAX_FEED_BYTES / 1_000_000)} MB`);
    }
    const declared =
        /^\s*<\?xml[^>]*\sencoding=["'](?<name>[\w\-]+)["']/v.exec(
            new TextDecoder('latin1').decode(bytes.subarray(0, 200)),
        )?.groups?.['name'] ??
        /charset=["']?(?<name>[\w\-]+)/iv.exec(response.headers.get('Content-Type') ?? '')?.groups?.['name'];
    const validators = { etag: response.headers.get('ETag'), lastModified: response.headers.get('Last-Modified') };
    try {
        return { xml: new TextDecoder(declared ?? 'utf8').decode(bytes), validators };
    } catch {
        // A name TextDecoder does not know.
        return { xml: new TextDecoder().decode(bytes), validators };
    }
}
