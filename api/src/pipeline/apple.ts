import { type Moment, momentOf } from '@news/shared';
import { and, asc, desc, eq, gte, isNotNull, isNull, or } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, schema } from '../db';
import { isFollowed } from '../settings/feeds';
import { foundApplePodcastsId } from '../settings/sources';
import { seenSince } from './cut';
import { Unsuccessful, mayPass, readBody } from './http';
import { type Retry, isRetryDue, keepFailure, keepUnlisted, retriesOf, settle } from './retries';

// Each podcast episode's page in Apple Podcasts, which the user's iPad and iPhone open in the Podcasts app. Apple's
// public lookup lists a show's latest episodes; an episode is matched to an item by its audio file or its title. An
// item Apple does not list yet is asked about again (./retries.ts), for as long as it could make the cut. A podcast's id
// there is found the same way: Apple's public search finds shows by its name, and the show is the one that lists its
// episodes.

const LOOKUP = 'https://itunes.apple.com/lookup';
const SEARCH = 'https://itunes.apple.com/search';
/** How many of the shows a search finds are looked at. The podcast has been the first wherever this was tried. */
const CANDIDATES = 3;
/** How many of a podcast's latest episodes are looked for in a show. */
const COMPARED = 10;
/**
 * How many of them a show must list to be the podcast. Apple lists only a few episodes of a show whose archive is paid
 * for.
 */
const ENOUGH = 2;
/** The most episodes Apple's lookup lists. */
const EPISODES = 200;
/** For how long a lookup is worded alike, and in how many ways: together more than the day Apple keeps an answer. */
const WORDED_MS = 25 * 60 * 1000;
const WORDINGS = 100;
/** How long between two requests: Apple allows about twenty a minute. */
const PACE_MS = 3000;
/** How long an episode that Apple does not list is looked for every hour. It is looked for once a day after that. */
const SOON_LISTED_MS = 2 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 12_000;
/** How much of an answer is read: two hundred episodes come to about 400 kB. */
const ANSWER_BYTES = 3_000_000;
/** The address an Apple link must have, which is this column's rule: api/src/db/schema.ts says why it is kept here. */
const APPLE_PODCASTS = 'https://podcasts.apple.com/';

const ANSWER = valibot.object({
    results: valibot.array(
        valibot.looseObject({
            kind: valibot.optional(valibot.string()),
            trackName: valibot.optional(valibot.string()),
            trackViewUrl: valibot.optional(valibot.string()),
            episodeUrl: valibot.optional(valibot.string()),
        }),
    ),
});

const FOUND = valibot.object({
    results: valibot.array(valibot.looseObject({ collectionId: valibot.optional(valibot.number()) })),
});

/** An episode as Apple lists it. */
export interface AppleEpisode {
    title: string;
    /** The audio file. */
    audio: string | null;
    link: string;
}

/** A title as it is compared: letters and digits alone, in lower case, so that punctuation and spacing do not count. */
function titleKey(title: string): string {
    return title
        .normalize('NFKC')
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}]/gv, '');
}

/**
 * An episode's address in Apple Podcasts without what Apple adds to count where it was linked from, or null if it is
 * not one.
 */
export function appleLink(address: string): string | null {
    const url = URL.parse(address);
    if (url?.href.startsWith(APPLE_PODCASTS) !== true) {
        return null;
    }
    const episode = url.searchParams.get('i');
    url.search = episode === null ? '' : `?i=${episode}`;
    return url.href;
}

/**
 * The episodes in an answer of Apple's lookup, leaving out the show itself and any that has no address. Null for an
 * answer that is not a lookup's.
 */
export function episodesOf(answer: unknown): AppleEpisode[] | null {
    const parsed = valibot.safeParse(ANSWER, answer);
    if (!parsed.success) {
        return null;
    }
    return parsed.output.results.flatMap(({ kind, trackName, trackViewUrl = '', episodeUrl }) => {
        const link = appleLink(trackViewUrl);
        return kind === 'podcast-episode' && trackName !== undefined && link !== null
            ? [{ title: trackName, audio: episodeUrl ?? null, link }]
            : [];
    });
}

/**
 * The shortest title that may be found inside a longer one, in letters and digits: a feed or Apple can put a number or
 * the show's name around an episode's title ("189: Hitler's Yacht"), but a short title is inside too many others.
 */
const LEAST_INSIDE = 12;

/**
 * The Apple episode that is this item: the one with its audio file as its link, else the one of its title, else the
 * only one whose title holds the item's or is held in it.
 */
export function matching(
    item: { title: string; link: string },
    episodes: readonly AppleEpisode[],
): AppleEpisode | undefined {
    const byAudio = episodes.find((episode) => episode.audio === item.link);
    const title = titleKey(item.title);
    if (byAudio !== undefined || title === '') {
        return byAudio;
    }
    const keyed = episodes.map((episode) => ({ episode, key: titleKey(episode.title) }));
    const same = keyed.find(({ key }) => key === title);
    if (same !== undefined) {
        return same.episode;
    }
    const around = keyed.filter(({ key }) => {
        const [shorter, longer] = key.length < title.length ? [key, title] : [title, key];
        return shorter.length >= LEAST_INSIDE && longer.includes(shorter);
    });
    return around.length === 1 ? around[0]?.episode : undefined;
}

/** Asks Apple, one request at a time. */
interface Asker {
    /** What Apple answers at an address. Throws when it gives no answer. */
    ask: (url: string) => Promise<unknown>;
    now: Date;
}

/** Thrown when Apple answers and does not know the podcast, which another hour is unlikely to change. */
class NotListed extends Error {}

/**
 * @param agent - What the pipeline calls itself, from userAgent().
 * @param paceMs - How long to wait between two requests.
 */
function askerOf(agent: string, now: Date, paceMs: number): Asker {
    let isFirst = true;
    return {
        now,
        ask: async (url) => {
            const wait = isFirst ? 0 : paceMs;
            isFirst = false;
            await new Promise((resolve) => {
                setTimeout(resolve, wait);
            });
            const response = await fetch(url, {
                headers: { 'User-Agent': agent },
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (!response.ok) {
                await response.body?.cancel();
                throw new Unsuccessful(response.status);
            }
            const { bytes, complete } = await readBody(response, ANSWER_BYTES);
            if (!complete) {
                throw new Error('The answer was too long');
            }
            const answer: unknown = JSON.parse(new TextDecoder().decode(bytes));
            return answer;
        },
    };
}

/**
 * The address of Apple's lookup for a show's latest episodes. Apple's servers answer an address from a copy for up to a
 * day, so an episode that came out since is not in it, however often it is asked. So the address changes every 25 minutes, by
 * asking for a few episodes fewer, and is answered with what Apple lists now.
 */
function lookupFor(appleId: number, now: Date): string {
    const limit = EPISODES - (Math.floor(now.getTime() / WORDED_MS) % WORDINGS);
    return `${LOOKUP}?id=${String(appleId)}&entity=podcastEpisode&limit=${String(limit)}`;
}

/** A show's latest episodes from Apple, none for an id that is not a show's. */
async function latestEpisodes({ ask, now }: Asker, appleId: number): Promise<AppleEpisode[]> {
    const episodes = episodesOf(await ask(lookupFor(appleId, now)));
    if (episodes === null) {
        throw new Error('The answer was not a list of episodes');
    }
    return episodes;
}

/** The ids of the shows Apple's search finds by a name, best first. */
async function showsNamed({ ask }: Asker, name: string): Promise<number[]> {
    const query = new URLSearchParams({ term: name, entity: 'podcast', limit: String(CANDIDATES) });
    const parsed = valibot.safeParse(FOUND, await ask(`${SEARCH}?${query.toString()}`));
    if (!parsed.success) {
        throw new Error('The answer was not a list of shows');
    }
    return parsed.output.results.flatMap(({ collectionId }) => (collectionId === undefined ? [] : [collectionId]));
}

/** A show in Apple Podcasts with the episodes Apple lists for it. */
interface AppleShow {
    appleId: number;
    episodes: AppleEpisode[];
}

/**
 * The show in Apple Podcasts that a podcast is. It is the one, of the first few Apple's search
 * finds by the podcast's name, that lists the most of the podcast's latest episodes, and at least ENOUGH of them. The
 * feed's address does not say: Apple lists some shows under another address, and some addresses under several shows.
 * Shows that list as many are one show listed twice, and the first serves.
 *
 * @throws NotListed when there is none.
 */
async function showOf(
    asker: Asker,
    name: string,
    latest: readonly { title: string; link: string }[],
): Promise<AppleShow> {
    let best: (AppleShow & { listed: number }) | undefined;
    for (const appleId of await showsNamed(asker, name)) {
        const episodes = await latestEpisodes(asker, appleId);
        const listed = latest.filter((row) => matching(row, episodes) !== undefined).length;
        if (listed > (best?.listed ?? 0)) {
            best = { appleId, episodes, listed };
        }
    }
    if (best === undefined || best.listed < ENOUGH) {
        throw new NotListed('No show Apple finds by this name lists its latest episodes');
    }
    return { appleId: best.appleId, episodes: best.episodes };
}

/** What a run's Apple lookups did. */
export interface AppleOutcome {
    /** Podcasts found in Apple Podcasts and given their id there. */
    appleIdsFound: number;
    /** Podcasts Apple was asked about, and episodes given an Apple link. */
    podcastsAsked: number;
    appleLinksFound: number;
    /** Each podcast that was not found in Apple Podcasts or that Apple gave no episodes for, and why, for the log. */
    appleFailed: { source: string; error: string }[];
}

/** An episode with no Apple link. */
interface Unlinked {
    id: string;
    title: string;
    link: string;
    createdAt: Moment;
}

/** A podcast to ask Apple about. */
interface Podcast {
    id: number;
    name: string;
    appleId: number | null;
    /** Its episodes that could make the cut and have no Apple link. */
    unlinked: Unlinked[];
}

/**
 * The podcasts that Apple is to be asked about at `now`: each that `username` follows, or anyone when it is null, with an
 * episode that could make the cut and has no Apple link. One asked about lately waits its turn, but for an episode that has come
 * in since to a podcast Apple knows.
 */
export async function podcastsToAsk(database: Orm, username: string | null, now: Date): Promise<Podcast[]> {
    const { item, source } = schema;
    const [rows, retries] = await Promise.all([
        database
            .select({
                sourceId: source.id,
                name: source.name,
                appleId: source.applePodcastsId,
                id: item.id,
                title: item.title,
                link: item.link,
                createdAt: item.createdAt,
            })
            .from(item)
            .innerJoin(source, eq(source.id, item.sourceId))
            .where(
                and(
                    eq(source.kind, 'listen'),
                    // An episode stored under a show that nobody follows now may be another feed's too, or have been read.
                    or(
                        isFollowed(database, username),
                        username === null ? isNotNull(source.applePodcastsId) : undefined,
                    ),
                    isNull(item.appleLink),
                    gte(item.createdAt, seenSince(now)),
                ),
            )
            .orderBy(asc(source.id), asc(item.id))
            .all(),
        retriesOf(database, 'apple'),
    ]);
    const isDue = (retry: Retry | undefined, unlinked: readonly Unlinked[]): boolean =>
        retry === undefined ||
        isRetryDue(retry, now) ||
        (retry.error === null && unlinked.some(({ createdAt }) => createdAt > retry.askedAt));
    return [...Map.groupBy(rows, ({ sourceId }) => sourceId)].flatMap(([id, episodes]) => {
        const [{ name, appleId } = { name: '', appleId: null }] = episodes;
        return isDue(retries.get(id), episodes) ? [{ id, name, appleId, unlinked: episodes }] : [];
    });
}

/**
 * The episodes Apple lists for a podcast. One that has no Apple id is first given that of its show, recorded as a change
 * the pipeline made. An id that is set is never replaced, so one set by hand stands, even while Apple was being asked; then
 * this is null, and the podcast is asked about again with that id.
 */
async function episodesFor(
    database: Orm,
    asker: Asker,
    { id, name, appleId }: Podcast,
    outcome: AppleOutcome,
): Promise<AppleEpisode[] | null> {
    if (appleId !== null) {
        const episodes = await latestEpisodes(asker, appleId);
        if (episodes.length === 0) {
            throw new NotListed(`Apple lists no episodes for id ${String(appleId)}`);
        }
        return episodes;
    }
    const { item } = schema;
    const latest = await database
        .select({ title: item.title, link: item.link })
        .from(item)
        .where(eq(item.sourceId, id))
        .orderBy(desc(item.publishedOn), desc(item.createdAt))
        .limit(COMPARED)
        .all();
    const show = await showOf(asker, name, latest);
    if (!(await foundApplePodcastsId(database, id, show.appleId))) {
        return null;
    }
    outcome.appleIdsFound += 1;
    return show.episodes;
}

/**
 * Asks Apple about each podcast that is due, finds the show of one that has no Apple id, and gives each episode Apple
 * lists its link there. One podcast at a time, so that one that fails costs no other. What Apple does not answer, or does
 * not list yet, is asked again as ./retries.ts says.
 *
 * @param agent - What the pipeline calls itself, from userAgent().
 * @param username - Whose podcasts to look up, the ones they follow. Everyone's without it.
 */
export async function lookUpAppleLinks(
    database: Orm,
    agent: string,
    now: Date,
    username: string | null = null,
    paceMs = PACE_MS,
): Promise<AppleOutcome> {
    const { item } = schema;
    const asker = askerOf(agent, now, paceMs);
    const outcome: AppleOutcome = { appleIdsFound: 0, podcastsAsked: 0, appleLinksFound: 0, appleFailed: [] };
    for (const podcast of await podcastsToAsk(database, username, now)) {
        const { id: sourceId, name, unlinked } = podcast;
        outcome.podcastsAsked += 1;
        try {
            const episodes = await episodesFor(database, asker, podcast, outcome);
            if (episodes === null) {
                continue;
            }
            const missing: Unlinked[] = [];
            for (const row of unlinked) {
                const episode = matching(row, episodes);
                if (episode === undefined) {
                    missing.push(row);
                } else {
                    await database.update(item).set({ appleLink: episode.link }).where(eq(item.id, row.id));
                    outcome.appleLinksFound += 1;
                }
            }
            const soon = momentOf(new Date(now.getTime() - SOON_LISTED_MS));
            await (missing.length === 0
                ? settle(database, sourceId, 'apple')
                : keepUnlisted(
                      database,
                      sourceId,
                      missing.some(({ createdAt }) => createdAt > soon),
                      now,
                  ));
        } catch (error) {
            const said = error instanceof Error ? error.message : String(error);
            outcome.appleFailed.push({ source: name, error: said });
            // Apple answers 403 to one that asks too often, which passes.
            const isPassing = !(error instanceof NotListed) && (mayPass(error) || said === 'HTTP 403');
            await keepFailure(database, { sourceId, subject: 'apple' }, { error: said, mayPass: isPassing, now });
        }
    }
    return outcome;
}
