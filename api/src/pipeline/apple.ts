import { and, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, schema } from '../db';
import { seenSince } from '../page/layout';
import { readBody } from './http';

// Each podcast episode's page in Apple Podcasts, which the reader's iPad and iPhone open in the Podcasts app. Apple's
// public lookup lists a show's latest episodes; an episode is matched to an item by its audio file or its title. An item
// Apple does not list yet is asked about again next run, for as long as it could reach the page.

const LOOKUP = 'https://itunes.apple.com/lookup';
/** The most episodes Apple's lookup lists. */
const EPISODES = 200;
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

/** An episode's address in Apple Podcasts without what Apple adds to count where it was linked from, or null if it is not one. */
export function appleLink(address: string): string | null {
    const url = URL.parse(address);
    if (url?.href.startsWith(APPLE_PODCASTS) !== true) {
        return null;
    }
    const episode = url.searchParams.get('i');
    url.search = episode === null ? '' : `?i=${episode}`;
    return url.href;
}

/** The episodes in an answer of Apple's lookup, leaving out the show itself and any that has no address. */
export function episodesOf(answer: unknown): AppleEpisode[] {
    const parsed = valibot.safeParse(ANSWER, answer);
    if (!parsed.success) {
        return [];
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

/** A show's latest episodes from Apple, or null when Apple does not answer with them. */
async function latestEpisodes(appleId: number, agent: string): Promise<AppleEpisode[] | null> {
    const url = `${LOOKUP}?id=${String(appleId)}&entity=podcastEpisode&limit=${String(EPISODES)}`;
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': agent },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!response.ok) {
            await response.body?.cancel();
            return null;
        }
        const { bytes, complete } = await readBody(response, ANSWER_BYTES);
        return complete ? episodesOf(JSON.parse(new TextDecoder().decode(bytes))) : null;
    } catch {
        return null;
    }
}

/** What a run's Apple lookups did. */
export interface AppleOutcome {
    /** Podcasts asked for their episodes, and episodes given an Apple link. */
    podcastsAsked: number;
    appleLinksFound: number;
}

/**
 * Gives each podcast episode young enough to reach the page, whose show has an Apple id, its link in Apple Podcasts.
 * Apple is asked once per show with such an episode, one show at a time, since it limits how often it is asked. A show
 * Apple does not answer for is left for the next run.
 *
 * @param agent - What the pipeline calls itself, from userAgent().
 */
export async function lookUpAppleLinks(database: Orm, agent: string, now: Date): Promise<AppleOutcome> {
    const { item, source } = schema;
    const wanting = await database
        .select({ id: item.id, title: item.title, link: item.link, appleId: source.applePodcastsId })
        .from(item)
        .innerJoin(source, eq(source.id, item.sourceId))
        .where(and(isNotNull(source.applePodcastsId), isNull(item.appleLink), gte(item.createdAt, seenSince(now))))
        .all();
    const byShow = Map.groupBy(wanting, (row) => row.appleId);
    let found = 0;
    for (const [appleId, items] of byShow) {
        const episodes = appleId === null ? null : await latestEpisodes(appleId, agent);
        for (const row of items) {
            const episode = episodes === null ? undefined : matching(row, episodes);
            if (episode !== undefined) {
                await database.update(item).set({ appleLink: episode.link }).where(eq(item.id, row.id));
                found += 1;
            }
        }
    }
    return { podcastsAsked: byShow.size, appleLinksFound: found };
}
