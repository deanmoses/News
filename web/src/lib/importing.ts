import { API, FOUND_SOURCES, type FoundSource, mayBePrivate, privateBecause, titleOf, toldApart } from '@news/shared';
import * as valibot from 'valibot';
import { errorText, okJson, post } from '#lib/http.ts';
import type { FeedEntry } from '#lib/opml.ts';

// Works out what of an OPML file the user can follow. The file is read here, in the browser, and the Worker is asked
// about its feeds one at a time, as "Add by URL" asks. So a slow one holds up no other, and no request is a long one.

/** Feeds asked about at once. */
const AT_ONCE = 6;
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/** A source in the file that the user does not follow. */
export interface Offered extends Pick<FoundSource, 'source' | 'add'> {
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
    const fresh = eachApart(feeds.filter(({ source }) => !source.following));
    return {
        sources: fresh.map((feed) => ({ source: feed.source, add: feed.add, apart: whyApart(feed, now) })),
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
 * The feeds with a title of its own for each, where several of the file go by one, as two called "Blog" do. The Worker tells each
 * apart from the sources that are here, but it is asked about one feed at a time.
 */
function eachApart(feeds: readonly FoundSource[]): FoundSource[] {
    const addresses = new Map<string, string[]>();
    return feeds.map((feed) => {
        const { id, name, section, kind, feedUrl } = feed.source;
        // The part of its title that is its own: a section's is the section.
        const titled = (own: string) => (section === null ? { name: own } : { name, section: own });
        const keyOf = (own: string): string => `${kind} ${titleOf({ section, ...titled(own) }).toLowerCase()}`;
        const called = (own: string): string[] => addresses.get(keyOf(own)) ?? [];
        // One that is here has the title that everyone knows it by.
        const own = id === null ? toldApart(section ?? name, feedUrl, called) : (section ?? name);
        addresses.set(keyOf(own), [...called(own), feedUrl]);
        return { ...feed, source: { ...feed.source, ...titled(own) }, add: { ...feed.add, ...titled(own) } };
    });
}

/** Why "Follow All" passes a feed over; null when it does not. */
function whyApart({ source, add, newest, stopped }: FoundSource, now: Date): string | null {
    if (stopped) {
        return 'you stopped following this';
    }
    if (source.id === null && mayBePrivate(add.feedUrl)) {
        return 'its address may be private to you';
    }
    if (newest === null) {
        return 'there is nothing in it';
    }
    return now.getTime() - Date.parse(newest) > YEAR_MS ? `nothing new since ${newest.slice(0, 4)}` : null;
}
