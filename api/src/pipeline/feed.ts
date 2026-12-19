import { DAY, type Day, type Moment, dayOf, momentOf } from '@news/shared';
import { decodeHTML, decodeXML } from 'entities';
import { XMLParser } from 'fast-xml-parser';
import * as valibot from 'valibot';
import {
    type Cleaned,
    type Raw,
    SUMMARY_LENGTH,
    TITLE_LENGTH,
    cleaned,
    isShort,
    plainText,
    videoSummary,
} from './clean';

// Reads an RSS or Atom feed into the items worth keeping, as the Python prototype did. Each oddity handled here is one a
// real feed showed the prototype. Tag names are matched with the prefixes feeds
// conventionally give them (`media:`, `itunes:`, `content:`), not by namespace.

/**
 * Raise it when a change here, or to what is stored of a feed, should reach feeds that have not changed since they were
 * last read: the next run then asks for every feed whole. Otherwise a site that says its feed is unchanged is taken at
 * its word.
 */
export const PARSER_VERSION = 7;

/** How many of its newest items a feed brings when it is first read, so that nobody is flooded, or pays, for its archive. */
export const FIRST_READ_ITEMS = 12;
/** The most that a feed read before brings in one go, in case one goes wrong. The busiest had 17 in a day, in December 2026. */
const LATER_READ_ITEMS = 50;
/** A feed last read longer ago than this is read as if for the first time. */
const STALE_DAYS = 7;
/** An item published longer ago than this is not collected. */
const MAX_AGE_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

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
    /**
     * The people it is by; empty when the feed names none. Null for a video or a podcast episode, whose feed names its channel
     * or its show: whoever reads the feed knows which it is (`pull()` in run.ts), and parseFeed() never answers null.
     */
    authors: string[] | null;
    /** What its feed files it under and would have it found by, as one list; empty when the feed has none. */
    categories: string[];
    /** How long it runs, which a podcast's feed says; null when the feed does not. */
    durationSeconds: number | null;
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

/** An item as its feed gives it, its title and summary in markup, before it is cleaned and checked. */
interface Unread extends Raw {
    guid: string | null;
    published: { at: number; day: Day } | null;
    image: string | undefined;
}

/** An item cleaned, before it is checked. */
type Draft = Cleaned<Unread>;

/** The text of each of the item's children named `name`. */
function texts(item: unknown, name: string): string[] {
    return children(item, name).map((child) => text(child));
}

/** What a feed would have an item found by, wherever in it Media RSS says so. */
function keywords(item: unknown): string[] {
    return [...texts(item, 'itunes:keywords'), ...descendants(item, 'media:keywords').map((each) => text(each))];
}

/** What an item's child named `name` says the feed calls it; null when that is nothing. */
function guid(item: unknown, name: string): string | null {
    return (childText(item, name) ?? '').trim() || null;
}

/** The name of each author an Atom feed, or an entry of one, names. */
function atomAuthors(of: unknown): string[] {
    return children(of, 'author')
        .map((author) => childText(author, 'name') ?? '')
        .filter((name) => name.trim() !== '');
}

function atomEntries(feed: unknown): Unread[] {
    // An entry that names no author is by the feed's, by the standard: a blog by one person names them once.
    const feedAuthors = atomAuthors(feed);
    return children(feed, 'entry').map((entry) => {
        const authors = atomAuthors(entry);
        const link = children(entry, 'link').find((each) => ['alternate', undefined].includes(attribute(each, 'rel')));
        const summary = childText(entry, 'summary') ?? '';
        const [video] = descendants(entry, 'media:description');
        // A YouTube entry has no content or summary, only the video's description.
        const body =
            (childText(entry, 'content') ?? '') || summary || (video === undefined ? '' : videoSummary(text(video)));
        return {
            guid: guid(entry, 'id'),
            title: childText(entry, 'title') ?? '',
            link: attribute(link, 'href') ?? '',
            summary: summary || body,
            published: published(childText(entry, 'published')) ?? published(childText(entry, 'updated')),
            image: image(entry, body),
            authors: authors.length > 0 ? authors : feedAuthors,
            categories: children(entry, 'category').map(
                (category) => attribute(category, 'label') ?? attribute(category, 'term') ?? '',
            ),
            keywords: keywords(entry),
            duration: childText(entry, 'itunes:duration'),
        };
    });
}

function rssItems(root: unknown): Unread[] {
    const artwork = attribute(children(children(root, 'channel')[0], 'itunes:image')[0], 'href');
    const items = descendants(root, 'item').map((item) => {
        const description = childText(item, 'description') ?? '';
        const body = (childText(item, 'content:encoded') ?? '') || description;
        return {
            guid: guid(item, 'guid'),
            title: childText(item, 'title') ?? '',
            link: (childText(item, 'link') ?? '').trim(),
            summary: description || body,
            published: published(childText(item, 'pubDate')),
            image: image(item, body) ?? ((artwork ?? '') || undefined),
            audio: attribute(children(item, 'enclosure')[0], 'url'),
            // An RSS `author` is an email address by the standard, so `dc:creator` is where most feeds name a person. One
            // that is there and empty names nobody.
            authors:
                [texts(item, 'dc:creator'), texts(item, 'author')]
                    .map((named) => named.filter((name) => name.trim() !== ''))
                    .find((named) => named.length > 0) ?? [],
            categories: texts(item, 'category'),
            keywords: keywords(item),
            duration: childText(item, 'itunes:duration'),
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

/** A feed's items, cleaned. A guid that several of them have tells none of them from the rest, so it counts as none. */
function drafts(rootName: string, root: unknown): Draft[] {
    const items = itemsOf(rootName, root);
    const timesUsed = Map.groupBy(items, (item) => item.guid);
    const publication = plainText(childText(channelOf(rootName, root), 'title') ?? '', TITLE_LENGTH);
    return items.map((item) => ({
        ...cleaned(item, publication),
        guid: (timesUsed.get(item.guid)?.length ?? 0) > 1 ? null : item.guid,
    }));
}

/** Where a feed says what it is: an Atom feed itself, or an RSS feed's channel. */
function channelOf(rootName: string, root: unknown): unknown {
    return rootName === 'feed' ? root : children(root, 'channel')[0];
}

/** A feed's items by the name of its root element, which says what kind of feed it is. */
function itemsOf(rootName: string, root: unknown): Unread[] {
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
        .slice(0, FIRST_READ_ITEMS);
    const [newest, oldest] = [dated[0], dated.at(-1)];
    const items = rootName === 'feed' ? [] : descendants(root, 'item');
    const audio = items.filter((item) =>
        children(item, 'enclosure').some((each) => attribute(each, 'type')?.startsWith('audio') === true),
    );
    const channel = channelOf(rootName, root);
    const description = childText(channel, rootName === 'feed' ? 'subtitle' : 'description') ?? '';
    return {
        title: plainText(childText(channel, 'title') ?? '', TITLE_LENGTH),
        description: plainText(description, SUMMARY_LENGTH),
        isAudio: audio.length * 2 > items.length,
        latest: dated.map(({ title }) => title),
        newest: newest?.day ?? null,
        daysBetween:
            newest === undefined || oldest === undefined || dated.length < 3
                ? null
                : (newest.at - oldest.at) / (dated.length - 1) / DAY_MS,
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

/** Every item the feed has, the newest first, with those too old for a run to collect, and Shorts. Throws as parseFeed() does. */
export function storiesIn(xml: string): FeedStory[] {
    return readableItems(xml).map(({ guid: called, title, link, published: { day } }) => ({
        guid: called,
        title,
        link,
        publishedOn: day,
    }));
}

/**
 * The feed's items from the last MAX_AGE_DAYS days, newest first, of those readableItems() has but for YouTube's Shorts.
 * Which of them a run takes is for taken() to say. Throws as readableItems() does.
 *
 * The items are copies. V8 makes a piece cut from a string a view of it, so one image's address would keep the whole feed in
 * memory for as long as the item is held. In December 2026 that came to 125 MB for the 117 feeds of a run, in a Worker with 128.
 *
 * @param xml - The feed as text. Space before the XML declaration, which some feeds have, is allowed.
 * @param now - The moment of the run.
 */
export function parseFeed(xml: string, now: Date): (FeedItem & { authors: string[] })[] {
    const cutoff = now.getTime() - MAX_AGE_DAYS * DAY_MS;
    const items = readableItems(xml)
        .filter((draft) => draft.published.at >= cutoff && !isShort(draft.link))
        .map((draft) => ({
            guid: draft.guid,
            title: draft.title,
            link: draft.link,
            summary: draft.summary,
            publishedOn: draft.published.day,
            imageUrl: isWebAddress(draft.image) ? draft.image : null,
            authors: draft.authors,
            categories: draft.categories,
            durationSeconds: draft.durationSeconds,
        }));
    return structuredClone(items);
}

/**
 * How many of a feed's items, the newest first, a run takes in when it does not have them: the first few of a feed that is new,
 * and all that one read before has had since, however many those are, up to a limit. The rest are from before
 * anybody followed it, or were passed over then.
 *
 * @param lastRead - When the feed last answered; null when it never has.
 */
export function taken(items: readonly Pick<FeedItem, 'publishedOn'>[], lastRead: Moment | null, now: Date): number {
    if (lastRead === null || now.getTime() - Date.parse(lastRead) > STALE_DAYS * DAY_MS) {
        return Math.min(items.length, FIRST_READ_ITEMS);
    }
    // A day early, since an item may be in its feed some hours after the time it gives, and a day is told in the feed's own zone.
    const since = dayOf(momentOf(new Date(Date.parse(lastRead) - DAY_MS)));
    const recent = items.filter(({ publishedOn }) => publishedOn >= since).length;
    return Math.min(items.length, Math.max(recent, FIRST_READ_ITEMS), LATER_READ_ITEMS);
}
