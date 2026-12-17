import { decodeHTML } from 'entities';

// All that is done to what a feed says of an item before it is stored, whatever the feed's format. It is done here and once:
// whoever reads an item shows it as it is stored.

export const TITLE_LENGTH = 200;
export const SUMMARY_LENGTH = 320;
/** A video description shorter than this once its standing links are cut says nothing worth showing. */
const VIDEO_SUMMARY_MIN = 40;

/** What is cleaned of an item. */
export interface Raw {
    title: string;
    link: string;
    summary: string;
}

/** The item with its title and summary as plain text, and its link without what only tells the site where a reader came from. */
export function cleaned<Item extends Raw>(item: Item): Item {
    return {
        ...item,
        title: plainText(item.title, TITLE_LENGTH),
        link: withoutTracking(item.link),
        summary: plainText(item.summary, SUMMARY_LENGTH),
    };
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
