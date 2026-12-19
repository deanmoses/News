import { decodeHTML } from 'entities';

// All that is done to what a feed says of an item before it is stored, whatever the feed's format. It is done here and once:
// whoever reads an item shows it as it is stored.

export const TITLE_LENGTH = 200;
export const SUMMARY_LENGTH = 320;
/** A video description shorter than this once its standing links are cut says nothing worth showing. */
const VIDEO_SUMMARY_MIN = 40;

/** The most authors kept of an item, and the most categories: past a dozen a feed is listing words to be found by. */
const AUTHORS_MOST = 10;
const CATEGORIES_MOST = 12;
/** A name or a category longer than this is a sentence, and is not kept. */
const NAME_LENGTH = 100;
const CATEGORY_LENGTH = 60;

/** What is cleaned of an item, as its feed gives it. */
export interface Raw {
    title: string;
    link: string;
    summary: string;
    /** Each author the feed names, as it names them: `dc:creator`, RSS `author` or Atom `author`. */
    authors: readonly string[];
    /** What the feed files it under, each `category`. */
    categories: readonly string[];
    /** The words it is to be found by, each a list between commas: `itunes:keywords` and `media:keywords`. */
    keywords: readonly string[];
    /** How long it runs, as `itunes:duration` has it; undefined when the feed does not say. */
    duration: string | undefined;
}

/** An item as it is stored. */
export type Cleaned<Item extends Raw> = Omit<Item, 'authors' | 'categories' | 'keywords' | 'duration'> & {
    /** The people it is by, each once; empty when the feed names none. */
    authors: string[];
    /** Its categories and then its keywords, as one list: they do the same job. Empty when the feed has none. */
    categories: string[];
    /** How long it runs; null when the feed does not say. */
    durationSeconds: number | null;
};

/**
 * The item with its title and summary as plain text, its link without what only tells the site where a reader came from, and
 * what else the feed says of it in the shape it is stored in.
 *
 * @param publication - What the feed calls itself, which is no author of its own items.
 */
export function cleaned<Item extends Raw>(item: Item, publication: string): Cleaned<Item> {
    const { authors, categories, keywords, duration, ...rest } = item;
    return {
        ...rest,
        title: plainText(item.title, TITLE_LENGTH),
        link: withoutTracking(item.link),
        summary: plainText(item.summary, SUMMARY_LENGTH),
        authors: authorsOf(authors, publication),
        categories: categoriesOf(categories, keywords),
        durationSeconds: secondsOf(duration),
    };
}

/** What follows a name and is part of it, where a comma would otherwise start another author. */
const NAME_SUFFIX = /^(?:jr|sr|i{2,3}|iv|ph\.?d|m\.?d)\.?$/iv;

/** `values`, each once whatever its capitals, in the order they came. */
function once(values: readonly string[]): string[] {
    const seen = new Set<string>();
    return values.filter((value) => {
        const isNew = !seen.has(value.toLowerCase());
        seen.add(value.toLowerCase());
        return isNew;
    });
}

/** The name in what RSS has for an author by its standard, "ada@example.com (Ada Lovelace)"; anything else as it is. */
function withoutAddress(author: string): string {
    const opens = author.indexOf('(');
    const address = author.slice(0, Math.max(opens, 0)).trim();
    return address.includes('@') && !address.includes(' ') && author.endsWith(')')
        ? author.slice(opens + 1, -1)
        : author;
}

/**
 * The people a feed names as an item's authors. Feeds write them every way: "By Ada Lovelace", "ada@example.com (Ada
 * Lovelace)", "Ada Lovelace and Grace Hopper", "Ada Lovelace, The Paper". So a leading "By" and an email address go, several
 * in one are told apart at each comma and "and", and one that is the publication's own name is left out. It can be wrong: a
 * name with a comma in it is taken for two.
 */
function authorsOf(named: readonly string[], publication: string): string[] {
    const paper = publication.trim().toLowerCase();
    const names = named
        .map((raw) => plainText(raw, 1000).replace(/^by\s+/iv, ''))
        .map((raw) => withoutAddress(raw))
        // Plain text has one space between words.
        // TypeScript refuses a bare `&` in a class under the `v` flag, and lint an escaped one.
        .flatMap((raw) => raw.split(/[,;\u{26}]| and /iv))
        .map((name) => name.trim())
        .reduce<string[]>((kept, name) => {
            const last = kept.at(-1);
            return NAME_SUFFIX.test(name) && last !== undefined
                ? [...kept.slice(0, -1), `${last}, ${name}`]
                : [...kept, name];
        }, [])
        .filter(
            (name) =>
                /\p{L}/v.test(name) &&
                !name.includes('@') &&
                name.length <= NAME_LENGTH &&
                name.toLowerCase() !== paper,
        );
    return once(names).slice(0, AUTHORS_MOST);
}

/**
 * An item's categories and then its keywords as one list, each once and as the feed spells it, the first dozen: the keywords
 * are what some feeds stuff. WordPress's "Uncategorized" says nothing.
 */
function categoriesOf(categories: readonly string[], keywords: readonly string[]): string[] {
    const all = [...categories, ...keywords.flatMap((list) => list.split(','))]
        .map((raw) => plainText(raw, 1000))
        .filter((term) => term !== '' && term.length <= CATEGORY_LENGTH && term.toLowerCase() !== 'uncategorized');
    return once(all).slice(0, CATEGORIES_MOST);
}

/** The longest anything may run and be believed: a day. */
const SECONDS_MOST = 24 * 60 * 60;

/** How long an episode runs, which `itunes:duration` gives as seconds, `h:mm:ss` or `mm:ss`. Null for anything else. */
function secondsOf(duration = ''): number | null {
    const { hours, minutes, seconds } =
        /^(?:(?:(?<hours>\d+):)?(?<minutes>\d+):)?(?<seconds>\d+(?:\.\d+)?)$/v.exec(duration.trim())?.groups ?? {};
    if (seconds === undefined) {
        return null;
    }
    const total = Math.round(Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds));
    return total > 0 && total <= SECONDS_MOST ? total : null;
}

/**
 * `link` without its `utm_` parameters, which would make one story in two feeds look like two. They alone are taken off, since they
 * are all that the feeds here were seen to add, in December 2026; the rest is left as it was written, since a site may need it.
 */
function withoutTracking(link: string): string {
    const {
        address = link,
        query,
        fragment = '',
    } = /^(?<address>[^?#]*)\?(?<query>[^#]*)(?<fragment>#.*)?$/v.exec(link)?.groups ?? {};
    if (query === undefined) {
        return link;
    }
    const kept = query.split('&').filter((parameter) => !/^utm_/iv.test(parameter));
    return `${address}${kept.length === 0 ? '' : `?${kept.join('&')}`}${fragment}`;
}

/** What WordPress ends a feed's summary with: "The post <title> appeared first on <site>.", or "first appeared on" */
const POST_FOOTER = /The post (?:(?!The post ).)* (?:appeared first|first appeared) on (?:(?!The post ).)*$/v;

/** `markup` as plain text on one line, without a WordPress footer, cut at a word to `length` characters. */
export function plainText(markup: string, length: number): string {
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

/** A line of a video description that starts the channel's standing links and promotions. */
const BOILERPLATE =
    /https?:\/\/|w{3}\.|^\W*(?:links?|subscribe|patreon|follow|sponsor|support|join|sign up|get |check out|sources?|chapters?|timestamps?|music|credits|merch|00:00|0:00)\b/iv;

/** A YouTube description up to the channel's standing links, or nothing when too little is left to say anything. */
export function videoSummary(description: string): string {
    const lines = description.split(/\r\n|\r|\n/v);
    const end = lines.findIndex((line) => BOILERPLATE.test(line));
    const summary = lines
        .slice(0, end === -1 ? lines.length : end)
        .map((line) => line.trim())
        .filter((line) => line !== '')
        .join(' ');
    return summary.length >= VIDEO_SUMMARY_MIN ? summary : '';
}

/** A YouTube Short's address: the feed links one under `/shorts/`, a full video under `/watch`. */
const SHORT = /^https?:\/\/(?:w{3}\.|m\.)?youtube\.com\/shorts\//v;

/** Whether `link` is a YouTube Short, which is never collected: it is made to grab attention, not to be read slowly. */
export function isShort(link: string): boolean {
    return SHORT.test(link);
}
