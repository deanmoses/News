import {
    ADD_SOURCES_MAX,
    API,
    FOUND_SOURCES,
    type FoundSource,
    type SharedSource,
    mayBePrivate,
    privateBecause,
} from '@news/shared';
import * as valibot from 'valibot';
import { errorText, okJson, post } from '#lib/http.ts';
import type { FeedEntry } from '#lib/opml.ts';
import { type Request, firstly } from '#lib/source-changes.svelte.ts';
import { keyOf } from '#lib/sources.ts';

// Works out what of an OPML file the user can follow. The file is read here, in the browser, and the Worker is asked
// about its feeds one at a time, as "Add by URL" asks. So a slow one holds up no other, and no request is a long one.

/** Feeds asked about at once. */
const AT_ONCE = 6;
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/** A source in the file that the user does not follow: one row, however many feeds of it the file has. */
export interface Offered {
    source: SharedSource;
    feeds: readonly FoundSource[];
    /** Why "Follow All" passes it over, to follow "because"; null when it does not. */
    apart: string | null;
}

/** What is in a file, but for what the user follows already. */
export interface Offer {
    sources: Offered[];
    /** The feeds that cannot be followed, and why, to follow "because". */
    refused: { name: string; why: string }[];
}

/** Asks about each of a file's feeds, and answers what there is to follow. */
export async function offerOf(entries: readonly FeedEntry[], now = new Date()): Promise<Offer> {
    const answers: (FoundSource | { name: string; why: string })[] = [];
    const waiting = [...entries.entries()];
    const worker = async (): Promise<void> => {
        for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
            const [index, entry] = next;
            answers[index] = await lookUp(entry);
        }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));

    const found = answers.filter((answer) => 'add' in answer);
    const feeds = [...new Map(found.map((feed) => [feed.add.feedUrl, feed])).values()];
    const fresh = toldApart(feeds.filter(({ source }) => !source.following));
    return {
        sources: [...Map.groupBy(fresh, ({ source }) => keyOf(source)).values()].flatMap((its) => offered(its, now)),
        refused: answers.filter((answer) => 'why' in answer),
    };
}

/** What is at one feed's address, or why it cannot be followed. An address known to be private is sent nowhere. */
async function lookUp({ name, feedUrl }: FeedEntry): Promise<FoundSource | { name: string; why: string }> {
    if (URL.canParse(feedUrl) && privateBecause(feedUrl) !== null) {
        return { name, why: 'its address is private to you' };
    }
    try {
        const { found } = valibot.parse(FOUND_SOURCES, await okJson(await post(API.findSources, { url: feedUrl })));
        // An address that is a web page by now names its feeds, the main one first.
        return found[0] ?? { name, why: 'it has no feed to follow' };
    } catch (error) {
        return { name, why: inWords(errorText(error)) };
    }
}

/** A refusal of the Worker's, which is about a URL just pasted, as it is said of a feed in a file, to follow "because". */
function inWords(refusal: string): string {
    if (/HTTP 4(?:04|10)$/v.test(refusal)) {
        return 'nothing is at its address any more';
    }
    if (refusal.startsWith("That site didn't answer")) {
        return "its site didn't answer";
    }
    return `${refusal.charAt(0).toLowerCase()}${refusal.slice(1).replace(/\.$/v, '')}`;
}

/**
 * The feeds with a name of their own for each that is of another site than the first of its name, as two called "Blog" are.
 * The Worker does so for a name that a source here has, but it is asked about one feed at a time.
 */
function toldApart(feeds: readonly FoundSource[]): FoundSource[] {
    const sites = new Map<string, string>();
    return feeds.map((feed) => {
        const { hostname } = new URL(feed.add.feedUrl);
        const key = keyOf(feed.source);
        const first = sites.get(key) ?? hostname;
        sites.set(key, first);
        if (first === hostname || isKnown(feed)) {
            return feed;
        }
        const name = `${feed.add.name} (${hostname.replace(/^w{3}\./v, '')})`;
        return { ...feed, source: { ...feed.source, name }, add: { ...feed.add, name } };
    });
}

/** Whether the feed is here already, so that its name is everyone's and its address no secret. */
function isKnown({ source, stoppedId }: FoundSource): boolean {
    return source.followedBy.length > 0 || stoppedId !== null;
}

/** The feeds of one title and kind as a source to follow: those "Follow All" takes, or when it takes none all of them. */
function offered(its: readonly FoundSource[], now: Date): Offered[] {
    const taken = its.filter((feed) => whyApart(feed, now) === null);
    const feeds = taken.length > 0 ? taken : its;
    const [first] = feeds;
    if (first === undefined) {
        return [];
    }
    return [
        {
            source: {
                ...first.source,
                feedUrls: feeds.map(({ add }) => add.feedUrl),
                followedBy: [...new Set(feeds.flatMap(({ source }) => source.followedBy))].toSorted(),
            },
            feeds,
            apart: whyApart(first, now),
        },
    ];
}

/** Why "Follow All" passes a feed over; null when it does not. */
function whyApart(feed: FoundSource, now: Date): string | null {
    const { add, newest, stoppedId } = feed;
    if (stoppedId !== null) {
        return 'you stopped following this';
    }
    if (!isKnown(feed) && mayBePrivate(add.feedUrl)) {
        return 'its address may be private to you';
    }
    if (newest === null) {
        return 'there is nothing in it';
    }
    return now.getTime() - Date.parse(newest) > YEAR_MS ? `nothing new since ${newest.slice(0, 4)}` : null;
}

/** What follows the feeds of a source the first time: those that are new are added together, and the others turned on again. */
export function requestsFor(feeds: readonly FoundSource[]): Request[] {
    const fresh = feeds.filter(({ stoppedId }) => stoppedId === null).map(({ add }) => add);
    return [
        ...(fresh.length === 0 ? [] : [{ method: 'POST', path: '/import', body: { sources: fresh } } as const]),
        ...feeds.filter(({ stoppedId }) => stoppedId !== null).map((feed) => firstly(feed)),
    ];
}

/** As many of `sources`, from the first, as can be added at once. */
export function atOnce(sources: readonly Offered[]): Offered[] {
    let feeds = 0;
    return sources.filter((source) => {
        feeds += source.feeds.length;
        return feeds <= ADD_SOURCES_MAX;
    });
}
