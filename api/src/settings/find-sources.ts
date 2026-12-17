import {
    type FoundSource,
    type Source,
    type SourceCadence,
    type SourceKind,
    privateBecause,
    siteName,
    titleOf,
    toldApart,
} from '@news/shared';
import * as valibot from 'valibot';
import type { Orm } from '../db';
import { type FeedAbout, aboutFeed, parseFeed } from '../pipeline/feed';
import { type Fetched, fetchFeed } from '../pipeline/fetch';
import { attributeOf, webAddress } from '../pipeline/images';
import { siteIcons } from '../reading-view/icons';
import { followers, latestLinks, siteOf } from './all-sources';
import { Refused } from './changes';
import { feedsKnownTo, standingOn } from './feeds';
import { refusePrivate } from './sources';

// Finds what there is to follow at a URL a user pasted: a feed, or a site, channel or show that names its own. It changes
// nothing, and what adds one is addSource(). Only the feeds a page names are looked at. A site that names none or refuses
// is left alone: no address is guessed.

/** How many of the feeds a page names are looked at. Most name one, and the main one first. */
const FEEDS_MAX = 5;
/** How many of a feed's latest titles the user is shown. */
const LATEST = 3;
const NAME_LENGTH = 80;
/** The longest a source's description may be (`SOURCE_DESCRIPTION`). */
const DESCRIPTION_LENGTH = 80;
/** What WordPress and Hugo say of a site whose owner never said anything. */
const UNSAID = /^(?:just another .*\bsite\.?$|recent content (?:in|on)\b)/iv;

const APPLE_SHOW = /^\/(?:[a-z]{2}\/)?podcast\/(?:[^\/]+\/)?id(?<id>\d{1,15})\/?$/v;
const APPLE_ANSWER = valibot.object({ results: valibot.array(valibot.looseObject({ feedUrl: valibot.string() })) });

/** What a site answered, and the address it was at in the end. */
type Answer = Extract<Fetched, { changed: true }>;

/** A feed that answered, and what it says of itself. */
interface Answered {
    feedUrl: string;
    about: FeedAbout;
}

/** What the user pasted as an address. People leave the `https://` out, as browsers do. */
function addressOf(pasted: string): URL {
    const url = URL.parse(/^[a-z][a-z\d+.\-]*:/iv.test(pasted) ? pasted : `https://${pasted}`);
    if (url === null || !/^https?:$/v.test(url.protocol) || !url.hostname.includes('.')) {
        throw new Refused(400, "That isn't a URL.");
    }
    url.hash = '';
    return url;
}

/** An address without what may differ between two of one feed: `http` or `https`, `www` and a slash at the end. */
function sameAs(address: string): string {
    return address.replace(/^https?:\/\/(?:w{3}\.)?/v, '').replace(/\/$/v, '');
}

/** What is at the address. Refuses when the site does not answer with it. */
async function ask(address: string, agent: string): Promise<Answer> {
    try {
        const fetched = await fetchFeed(address, agent);
        if (fetched.changed) {
            return fetched;
        }
    } catch (error) {
        const said = error instanceof Error ? error.message : String(error);
        throw new Refused(400, `That site didn't answer: ${said}`);
    }
    throw new Refused(400, "That site didn't answer.");
}

/** The id of the show in Apple Podcasts that the address is of, or null when it is of something else. */
function appleShow({ hostname, pathname }: URL): number | null {
    const id = hostname === 'podcasts.apple.com' ? APPLE_SHOW.exec(pathname)?.groups?.['id'] : undefined;
    return id === undefined ? null : Number(id);
}

/** The feed of a show, which Apple's public lookup gives. */
async function feedOfShow(id: number, agent: string): Promise<string> {
    const { xml: answer } = await ask(`https://itunes.apple.com/lookup?id=${String(id)}&entity=podcast`, agent);
    let json: unknown;
    try {
        json = JSON.parse(answer);
    } catch {
        json = null;
    }
    const parsed = valibot.safeParse(APPLE_ANSWER, json);
    const feedUrl = parsed.success ? parsed.output.results[0]?.feedUrl : undefined;
    if (feedUrl === undefined || !URL.canParse(feedUrl)) {
        throw new Refused(404, 'Apple Podcasts gives no feed for that show.');
    }
    return feedUrl;
}

/** The feeds a page names as its own, in its order, without those of its comments. */
function feedLinks(html: string, base: string): string[] {
    const links = [...html.matchAll(/<link\s[^>]+>/giv)].flatMap(([tag]) => {
        const isFeed =
            /\balternate\b/iv.test(attributeOf(tag, 'rel') ?? '') &&
            /^application\/(?:rss|atom)\+xml/iv.test(attributeOf(tag, 'type') ?? '');
        const address = isFeed ? webAddress(attributeOf(tag, 'href') ?? '', base) : null;
        const isOfComments = /comments/iv.test(`${attributeOf(tag, 'title') ?? ''} ${address ?? ''}`);
        return address === null || isOfComments ? [] : [address];
    });
    return [...new Set(links)];
}

/**
 * What a feed says of itself, or null for what the pipeline could not read. Its address is the one asked, or where that led
 * when only the `https` or the like differs, so that it is kept as the site has it.
 */
function read(asked: string, { xml, url }: Answer): Answered | null {
    // A web page can be long, and is no feed however well it parses.
    if (/<html\b/iv.test(xml.slice(0, 1000))) {
        return null;
    }
    try {
        parseFeed(xml, new Date());
        return { feedUrl: sameAs(asked) === sameAs(url) ? url : asked, about: aboutFeed(xml) };
    } catch {
        return null;
    }
}

/**
 * Whether two feeds of a site are one, given in two formats: most of their latest titles are the same. Their names may
 * differ, their links by what counts the visits, and one may be an item behind. As many of each are compared as the shorter
 * has, so a feed of one section is not taken for the one of the whole site.
 */
function isSameFeed({ about: one }: Answered, { about: other }: Answered): boolean {
    const length = Math.min(one.latest.length, other.latest.length);
    if (length < 3) {
        return one.title === other.title;
    }
    const titles = new Set(one.latest.slice(0, length));
    return other.latest.slice(0, length).filter((title) => titles.has(title)).length * 2 > length;
}

/** The feeds at an address: itself, or those that the page there names. */
async function feedsAt(address: string, agent: string): Promise<Answered[]> {
    const answer = await ask(address, agent);
    const itself = read(address, answer);
    if (itself !== null) {
        return [itself];
    }
    const named = feedLinks(answer.xml, answer.url);
    const [first] = named;
    if (first === undefined) {
        throw new Refused(404, 'That site has no feed to follow.');
    }
    const open = named.filter((feedUrl) => privateBecause(feedUrl) === null);
    if (open.length === 0) {
        refusePrivate(first);
    }
    const answered = await Promise.all(
        open.slice(0, FEEDS_MAX).map(async (feedUrl) => {
            try {
                return read(feedUrl, await ask(feedUrl, agent));
            } catch {
                return null;
            }
        }),
    );
    const feeds = answered.filter((feed) => feed !== null);
    if (feeds.length === 0) {
        throw new Refused(400, "That site's feed can't be read.");
    }
    return feeds;
}

function kindOf(feedUrl: string, { isAudio }: FeedAbout): SourceKind {
    if (/(?:^|\.)youtube\.com$/v.test(new URL(feedUrl).hostname)) {
        return 'watch';
    }
    return isAudio ? 'listen' : 'read';
}

/** How often the feed publishes; the slower when its items do not tell. */
function cadenceOf({ daysBetween }: FeedAbout): SourceCadence {
    if (daysBetween === null || daysBetween > 14) {
        return 'monthly';
    }
    return daysBetween > 2 ? 'weekly' : 'daily';
}

/** The feed's own line on what it is, where it has one short enough: the whole of it, or its first sentence. */
function lineOf({ title, description }: Pick<FeedAbout, 'title' | 'description'>): string | null {
    const line = [description, /^.*?[.!?](?=\s)/v.exec(description)?.[0] ?? ''].find(
        (text) => text !== '' && text.length <= DESCRIPTION_LENGTH,
    );
    return line === undefined || line === title || UNSAID.test(line) ? null : line;
}

/**
 * What to call a new source. One of a site whose feeds here are all sections of one publication is taken for another of
 * them, with its own title as the section. A title that another source of the kind has is told apart from it.
 */
function calledAs(
    { feedUrl, about }: Answered,
    kind: SourceKind,
    known: readonly Source[],
): Pick<Source, 'name' | 'section'> {
    const site = siteName(feedUrl);
    const name = about.title.slice(0, NAME_LENGTH).trim() || site;
    const ofKind = known.filter((feed) => feed.kind === kind);
    const called = (title: string): string[] =>
        ofKind
            .filter((feed) => titleOf(feed).toLowerCase() === title.toLowerCase())
            .map(({ feedUrl: address }) => address);
    const beside = ofKind.filter((feed) => siteName(feed.feedUrl) === site);
    const [first] = beside;
    if (
        first !== undefined &&
        first.name !== name &&
        beside.every((feed) => feed.name === first.name && feed.section !== null)
    ) {
        const publication = first.name;
        return {
            name: publication,
            section: toldApart(name, feedUrl, (section) => called(titleOf({ name: publication, section }))),
        };
    }
    return { name: toldApart(name, feedUrl, called), section: null };
}

/**
 * The feeds to follow at `pasted`, as `username` may know them: one that somebody follows with who does, and one that is
 * there only because others stopped it or turned it down as if it were new.
 *
 * @param agent - What the pipeline calls itself to the sites it asks, from userAgent().
 */
export async function findSources(
    database: Orm,
    username: string,
    pasted: string,
    agent: string,
): Promise<FoundSource[]> {
    const address = addressOf(pasted);
    refusePrivate(address.href);
    const show = appleShow(address);
    const start = show === null ? address.href : await feedOfShow(show, agent);
    refusePrivate(start);

    const answered = await feedsAt(start, agent);
    const [known, byFeed, latest, iconFor] = await Promise.all([
        feedsKnownTo(database, username),
        followers(database),
        latestLinks(database),
        siteIcons(database),
    ]);
    const each = answered.map((feed) => {
        const same = known.filter(({ feedUrl }) => sameAs(feedUrl) === sameAs(feed.feedUrl));
        return { feed, there: same.find(({ active }) => active) ?? same[0] };
    });
    // Of one feed in two formats, the one the user follows is told, or else one that is here, or else the site's first.
    const feeds = [
        ...each.filter(({ there }) => there?.active === true),
        ...each.filter(({ there }) => there?.active === false),
        ...each.filter(({ there }) => there === undefined),
    ].filter(({ feed }, index, all) => all.slice(0, index).every((before) => !isSameFeed(before.feed, feed)));
    const found = feeds.map(({ feed, there }): FoundSource => {
        const kind = there?.kind ?? kindOf(feed.feedUrl, feed.about);
        const source: Source = there ?? {
            id: 0,
            ...calledAs(feed, kind, known),
            feedUrl: feed.feedUrl,
            kind,
            cadence: cadenceOf(feed.about),
            applePodcastsId: kind === 'listen' ? show : null,
            description: lineOf(feed.about),
            active: false,
            inactiveReason: null,
            priority: 'normal',
        };
        const { name, section, feedUrl, cadence, applePodcastsId, description } = source;
        const link = there === undefined ? undefined : latest.get(there.id);
        return {
            source: {
                id: there?.id ?? null,
                name,
                section,
                kind,
                description,
                site: siteOf(source, link),
                icon: iconFor(link ?? ''),
                following: source.active,
                priority: source.priority,
                feedUrl,
                followedBy: (there === undefined ? [] : (byFeed.get(there.id) ?? [])).filter(
                    (follower) => follower !== username,
                ),
            },
            latest: feed.about.latest.slice(0, LATEST),
            newest: feed.about.newest,
            add: {
                name,
                ...(section === null ? {} : { section }),
                feedUrl,
                kind,
                cadence,
                ...(applePodcastsId === null ? {} : { applePodcastsId }),
                // One that was there before may have a longer description than one may now be given.
                ...(description === null || there !== undefined ? {} : { description }),
            },
            stopped: there !== undefined && standingOn(there) === 'stopped',
        };
    });
    // Of two that a site calls the same, the user could not tell which is which, so they are given the first.
    return [...Map.groupBy(found, ({ source }) => `${source.kind} ${titleOf(source)}`).values()].flatMap(([first]) =>
        first === undefined ? [] : [first],
    );
}
