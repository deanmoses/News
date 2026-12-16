import { and, asc, desc, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, schema } from '../db';
import { isFollowed } from '../settings/feeds';
import { foundApplePodcastsId } from '../settings/sources';
import { seenSince } from './cut';
import { readBody } from './http';

// Each podcast episode's page in Apple Podcasts, which the user's iPad and iPhone open in the Podcasts app. Apple's
// public lookup lists a show's latest episodes; an episode is matched to an item by its audio file or its title. An
// item Apple does not list yet is asked about again next run, for as long as it could make the cut. A podcast's id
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
/** How many hours go by before a lookup is worded the same again, which is to be more than the day Apple keeps an answer. */
const WORDINGS = 100;
const HOUR_MS = 60 * 60 * 1000;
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

/** What Apple answers at an address, or why it gave no answer, in a line. */
async function ask(url: string, agent: string): Promise<{ answer: unknown } | string> {
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': agent },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!response.ok) {
            await response.body?.cancel();
            return `HTTP ${String(response.status)}`;
        }
        const { bytes, complete } = await readBody(response, ANSWER_BYTES);
        return complete ? { answer: JSON.parse(new TextDecoder().decode(bytes)) } : 'The answer was too long';
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}

/**
 * The address of Apple's lookup for a show's latest episodes. Apple's servers answer an address from a copy for up to a
 * day, so an episode that came out since is not in it, however often it is asked. So each hour's address is its own, by
 * asking for a few episodes fewer, and is answered with what Apple lists now.
 */
function lookupFor(appleId: number, now: Date): string {
    const limit = EPISODES - (Math.floor(now.getTime() / HOUR_MS) % WORDINGS);
    return `${LOOKUP}?id=${String(appleId)}&entity=podcastEpisode&limit=${String(limit)}`;
}

/** A show's latest episodes from Apple, none for an id that is not a show's, or why Apple did not answer with them. */
async function latestEpisodes(appleId: number, agent: string, now: Date): Promise<AppleEpisode[] | string> {
    const asked = await ask(lookupFor(appleId, now), agent);
    if (typeof asked === 'string') {
        return asked;
    }
    return episodesOf(asked.answer) ?? 'The answer was not a list of episodes';
}

/** The ids of the shows Apple's search finds by a name, best first, or why it did not answer with them. */
async function showsNamed(name: string, agent: string): Promise<number[] | string> {
    const query = new URLSearchParams({ term: name, entity: 'podcast', limit: String(CANDIDATES) });
    const asked = await ask(`${SEARCH}?${query.toString()}`, agent);
    if (typeof asked === 'string') {
        return asked;
    }
    const parsed = valibot.safeParse(FOUND, asked.answer);
    return parsed.success
        ? parsed.output.results.flatMap(({ collectionId }) => (collectionId === undefined ? [] : [collectionId]))
        : 'The answer was not a list of shows';
}

/** A show in Apple Podcasts with the episodes Apple lists for it. */
interface AppleShow {
    appleId: number;
    episodes: AppleEpisode[];
}

/**
 * The show in Apple Podcasts that a podcast is, or why none was found. It is the one, of the first few Apple's search
 * finds by the podcast's name, that lists the most of the podcast's latest episodes, and at least ENOUGH of them. The
 * feed's address does not say: Apple lists some shows under another address, and some addresses under several shows.
 * Shows that list as many are one show listed twice, and the first serves.
 */
async function showOf(
    name: string,
    latest: readonly { title: string; link: string }[],
    agent: string,
    now: Date,
): Promise<AppleShow | string> {
    const shows = await showsNamed(name, agent);
    if (typeof shows === 'string') {
        return shows;
    }
    let best: (AppleShow & { listed: number }) | undefined;
    for (const appleId of shows) {
        const episodes = await latestEpisodes(appleId, agent, now);
        if (typeof episodes === 'string') {
            return episodes;
        }
        const listed = latest.filter((row) => matching(row, episodes) !== undefined).length;
        if (listed > (best?.listed ?? 0)) {
            best = { appleId, episodes, listed };
        }
    }
    return best !== undefined && best.listed >= ENOUGH
        ? { appleId: best.appleId, episodes: best.episodes }
        : 'No show Apple finds by this name lists its latest episodes';
}

/** What a run's Apple lookups did. */
export interface AppleOutcome {
    /** Podcasts found in Apple Podcasts and given their id there. */
    appleIdsFound: number;
    /** Podcasts asked for their episodes, and episodes given an Apple link. */
    podcastsAsked: number;
    appleLinksFound: number;
    /**
     * Each podcast that was not found in Apple Podcasts or that Apple gave no episodes for, and why. Its episodes wait
     * for a run that goes better, and are not shown until then, so the run is not good.
     */
    appleFailed: { source: string; error: string }[];
}

/**
 * Gives each followed podcast that has no Apple id the id of the show that lists its latest episodes, and answers the
 * shows found with their episodes. An id that is set is never replaced, so one set by hand stands, even while Apple
 * was being asked. It is recorded as a change the pipeline made. A podcast with no episodes yet waits for a run after
 * its feed answers.
 */
async function findAppleIds(
    database: Orm,
    agent: string,
    now: Date,
    username: string | null,
    outcome: AppleOutcome,
): Promise<Map<number, AppleEpisode[]>> {
    const { item, source } = schema;
    const found = new Map<number, AppleEpisode[]>();
    const unfound = await database
        .select({ id: source.id, name: source.name })
        .from(source)
        .where(and(eq(source.kind, 'listen'), isFollowed(database, username), isNull(source.applePodcastsId)))
        .orderBy(asc(source.id))
        .all();
    for (const { id, name } of unfound) {
        const latest = await database
            .select({ title: item.title, link: item.link })
            .from(item)
            .where(eq(item.sourceId, id))
            .orderBy(desc(item.publishedOn), desc(item.createdAt))
            .limit(COMPARED)
            .all();
        if (latest.length === 0) {
            continue;
        }
        const show = await showOf(name, latest, agent, now);
        if (typeof show === 'string') {
            outcome.appleFailed.push({ source: name, error: show });
            continue;
        }
        if (await foundApplePodcastsId(database, id, show.appleId)) {
            found.set(show.appleId, show.episodes);
            outcome.appleIdsFound += 1;
        }
    }
    return found;
}

/**
 * Finds each podcast that has no Apple id its show in Apple Podcasts, then gives each podcast episode young enough to
 * make the cut, whose show has an id, its link there. Apple is asked once per show with such an episode, one show at
 * a time, since it limits how often it is asked. A podcast that is not found, and a show Apple does not answer for, is
 * left for the next run, and named in what the run did.
 *
 * @param agent - What the pipeline calls itself, from userAgent().
 * @param username - Whose podcasts to look up, the ones they follow. Everyone's without it.
 */
export async function lookUpAppleLinks(
    database: Orm,
    agent: string,
    now: Date,
    username: string | null = null,
): Promise<AppleOutcome> {
    const { item, source } = schema;
    const outcome: AppleOutcome = { appleIdsFound: 0, podcastsAsked: 0, appleLinksFound: 0, appleFailed: [] };
    const found = await findAppleIds(database, agent, now, username, outcome);
    const wanting = await database
        .select({ id: item.id, title: item.title, link: item.link, appleId: source.applePodcastsId, name: source.name })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
        .where(
            and(
                isNotNull(source.applePodcastsId),
                isNull(item.appleLink),
                gte(item.createdAt, seenSince(now)),
                username === null ? undefined : isFollowed(database, username),
            ),
        )
        .all();
    const byShow = Map.groupBy(wanting, (row) => row.appleId);
    outcome.podcastsAsked = byShow.size;
    for (const [appleId, items] of byShow) {
        if (appleId === null) {
            continue;
        }
        const episodes = found.get(appleId) ?? (await latestEpisodes(appleId, agent, now));
        if (typeof episodes === 'string' || episodes.length === 0) {
            const error = typeof episodes === 'string' ? episodes : `Apple lists no episodes for id ${String(appleId)}`;
            outcome.appleFailed.push({ source: items[0]?.name ?? String(appleId), error });
            continue;
        }
        for (const row of items) {
            const episode = matching(row, episodes);
            if (episode !== undefined) {
                await database.update(item).set({ appleLink: episode.link }).where(eq(item.id, row.id));
                outcome.appleLinksFound += 1;
            }
        }
    }
    return outcome;
}
