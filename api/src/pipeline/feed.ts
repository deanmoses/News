import { DAY, type Day } from '@news/shared';
import { decodeHTML, decodeXML } from 'entities';
import { XMLParser } from 'fast-xml-parser';
import * as valibot from 'valibot';

// Reads an RSS or Atom feed into the items worth keeping, as the Python prototype did. Each oddity handled here is one a
// real feed showed the prototype. Tag names are matched with the prefixes feeds
// conventionally give them (`media:`, `itunes:`, `content:`), not by namespace.

/**
 * Raise it when a change here, or to what is stored of a feed, should reach feeds that have not changed since they were
 * last read: the next run then asks for every feed whole. Otherwise a site that says its feed is unchanged is taken at
 * its word.
 */
export const PARSER_VERSION = 3;

/** How many of a feed's newest items one run keeps. */
export const MAX_PER_FEED = 12;
/** An item published longer ago than this is not collected. */
const MAX_AGE_DAYS = 60;

const TITLE_LENGTH = 200;
const SUMMARY_LENGTH = 320;
/** A video description shorter than this once its standing links are cut says nothing worth showing. */
const VIDEO_SUMMARY_MIN = 40;

/** One item of a feed, as the `item` table holds it. */
export interface FeedItem {
    /** What the feed calls it, which should stay when its link changes. Null when the feed gives none to go by. */
    guid: string | null;
    title: string;
    /** Where it is read, watched or heard. For a podcast episode with no page of its own, the audio file. */
    link: string;
    /** Plain text, empty when the feed gave nothing worth showing. */
    summary: string;
    /** The day it was published where it was published. */
    publishedOn: Day;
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
function published(raw = ''): { at: number; day: Day } | null {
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
    // A year past 9999 is a date to JavaScript, though not a day anything here can hold.
    const day = valibot.safeParse(DAY, new Date(at + offset * 60_000).toISOString().slice(0, 10));
    return day.success ? { at, day: day.output } : null;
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
    guid: string | null;
    title: string;
    link: string;
    summary: string;
    published: { at: number; day: Day } | null;
    image: string | undefined;
}

/** What an item's child named `name` says the feed calls it; null when that is nothing. */
function guid(item: unknown, name: string): string | null {
    return (childText(item, name) ?? '').trim() || null;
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
            guid: guid(entry, 'id'),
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
            guid: guid(item, 'guid'),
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

/** A YouTube Short's address: the feed links one under `/shorts/`, a full video under `/watch`. */
const SHORT = /^https?:\/\/(?:w{3}\.|m\.)?youtube\.com\/shorts\//v;

/** Whether `link` is a YouTube Short, which is never collected: it is made to grab attention, not to be read slowly. */
export function isShort(link: string): boolean {
    return SHORT.test(link);
}

function isWebAddress(url: string | undefined): url is string {
    return url !== undefined && /^https?:\/\/./v.test(url);
}

/** A feed's items. A guid that several of them have tells none of them from the rest, so it counts as none. */
function drafts(rootName: string, root: unknown): Draft[] {
    const items = itemsOf(rootName, root);
    const timesUsed = Map.groupBy(items, (item) => item.guid);
    return items.map((item) => ((timesUsed.get(item.guid)?.length ?? 0) > 1 ? { ...item, guid: null } : item));
}

/** A feed's items by the name of its root element, which says what kind of feed it is. */
function itemsOf(rootName: string, root: unknown): Draft[] {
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

/** The name of the document's outermost element, and the element. Throws when there is none. */
function rootOf(xml: string): [string, unknown] {
    const document: unknown = parser.parse(xml.trim());
    const [rootName, [root]] = Object.entries(isElement(document) ? document : {}).find(
        (entry): entry is [string, unknown[]] => !entry[0].startsWith('?') && Array.isArray(entry[1]),
    ) ?? ['', []];
    if (root === undefined) {
        throw new Error('Not a feed: no XML element');
    }
    return [rootName, root];
}

/** What a feed says of itself, for a user who is choosing whether to follow it. */
export interface FeedAbout {
    /** Empty when the feed has no name. */
    title: string;
    /** Empty when it says nothing of itself. */
    description: string;
    /** Whether it is a podcast: most of what it holds is audio. */
    isAudio: boolean;
    /** The titles of its latest items, the newest first, however old they are. */
    latest: string[];
    /** The day of the newest of them; null when it has none. */
    newest: Day | null;
    /** How many days go by between its latest items; null when it has too few to tell. */
    daysBetween: number | null;
}

/** Reads what a feed says of itself. Throws when `xml` is not an RSS or Atom feed. */
export function aboutFeed(xml: string): FeedAbout {
    const [rootName, root] = rootOf(xml);
    const dated = drafts(rootName, root)
        .flatMap((draft) =>
            draft.published === null || draft.title === '' || isShort(draft.link)
                ? []
                : [{ title: draft.title, at: draft.published.at, day: draft.published.day }],
        )
        .toSorted((a, b) => b.at - a.at)
        .slice(0, MAX_PER_FEED);
    const [newest, oldest] = [dated[0], dated.at(-1)];
    const items = rootName === 'feed' ? [] : descendants(root, 'item');
    const audio = items.filter((item) =>
        children(item, 'enclosure').some((each) => attribute(each, 'type')?.startsWith('audio') === true),
    );
    const channel = rootName === 'feed' ? root : children(root, 'channel')[0];
    const description = childText(channel, rootName === 'feed' ? 'subtitle' : 'description') ?? '';
    return {
        title: clean(childText(channel, 'title') ?? '', TITLE_LENGTH),
        description: clean(description, SUMMARY_LENGTH),
        isAudio: audio.length * 2 > items.length,
        latest: dated.map(({ title }) => title),
        newest: newest?.day ?? null,
        daysBetween:
            newest === undefined || oldest === undefined || dated.length < 3
                ? null
                : (newest.at - oldest.at) / (dated.length - 1) / (24 * 60 * 60 * 1000),
    };
}

/** An item with all that one must have. */
type Readable = Draft & { published: NonNullable<Draft['published']> };

/**
 * The feed's items that have a title, a web address and a date, the newest first. Throws when
 * `xml` is not an RSS or Atom feed, and when it has items but none with all three, so a feed this cannot read is a failure
 * the run reports and not a source that went quiet.
 */
function readableItems(xml: string): Readable[] {
    const [rootName, root] = rootOf(xml);
    const all = drafts(rootName, root);
    const readable = all.flatMap((draft) =>
        draft.published !== null && draft.title !== '' && isWebAddress(draft.link)
            ? [{ ...draft, published: draft.published }]
            : [],
    );
    if (all.length > 0 && readable.length === 0) {
        throw new Error(`None of the feed's ${String(all.length)} stories has a title, a web address and a date`);
    }
    return readable.toSorted((a, b) => b.published.at - a.published.at);
}

/** What tells one item of a feed from the rest, wherever the feed is. */
export type FeedStory = Pick<FeedItem, 'guid' | 'title' | 'link' | 'publishedOn'>;

/** Every item the feed has, the newest first, with those no run collects: old ones, and Shorts. Throws as parseFeed() does. */
export function storiesIn(xml: string): FeedStory[] {
    return readableItems(xml).map(({ guid: called, title, link, published: { day } }) => ({
        guid: called,
        title,
        link,
        publishedOn: day,
    }));
}

/**
 * The feed's newest items from the last MAX_AGE_DAYS days, at most MAX_PER_FEED, newest first, of those readableItems()
 * has but for YouTube's Shorts. Throws as it does.
 *
 * @param xml - The feed as text. Space before the XML declaration, which some feeds have, is allowed.
 * @param now - The moment of the run.
 */
export function parseFeed(xml: string, now: Date): FeedItem[] {
    const cutoff = now.getTime() - MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
    return readableItems(xml)
        .filter((draft) => draft.published.at >= cutoff && !isShort(draft.link))
        .slice(0, MAX_PER_FEED)
        .map((draft) => ({
            guid: draft.guid,
            title: draft.title,
            link: draft.link,
            summary: draft.summary,
            publishedOn: draft.published.day,
            imageUrl: isWebAddress(draft.image) ? draft.image : null,
        }));
}
