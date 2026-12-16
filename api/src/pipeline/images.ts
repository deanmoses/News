import { momentOf } from '@news/shared';
import { and, eq, isNull, lte, or } from 'drizzle-orm';
import { decodeHTML } from 'entities';
import { type Orm, schema } from '../db';
import { Unsuccessful, mayPass, readBody } from './http';
import { pooled } from './pool';
import { isShownTo, scoreOf } from './scores';

// Pictures for the items that made the cut for a user, as the Python prototype found them: an article's own image
// from its page when its feed gave none, and each site's icon. Every page and site is asked once, whatever it answers,
// and always under the pipeline's own name: a site that refuses automated requests gets a plain tile. Only a page with a
// fault that may pass, such as a timeout, is asked again, by a later run and TRIES times in all.
//
// The pictures are everyone's, and the runs of two users go on at once. So each page is marked as asked before it is,
// and only the run that marked it asks; one that a run died in the middle of asking keeps its plain tile. Two runs may
// both ask a site for its icon, the first time it is seen.

/** Requests in flight at once: as many connections as a Worker may have open. */
const CONCURRENCY = 6;
/** How long a page or an icon gets to answer. */
const TIMEOUT_MS = 12_000;
/** How many times a page that does not answer is asked, and how long it is left between. */
const TRIES = 3;
const RETRY_MS = 60 * 60 * 1000;
/** How much of an article page is read for its image. */
const PAGE_BYTES = 1_500_000;
/** How much of a site's home page is read for its icon. */
const HOME_BYTES = 400_000;
/** An icon larger than this is not kept. */
const ICON_BYTES = 200_000;

/** `url` against `base` as a web address, or null when it is not one. */
export function webAddress(url: string, base: string): string | null {
    const resolved = URL.parse(decodeHTML(url).trim(), base);
    return resolved !== null && /^https?:$/v.test(resolved.protocol) ? resolved.href : null;
}

/** What a tag's attribute holds, undecoded. */
export function attributeOf(tag: string, name: string): string | undefined {
    return new RegExp(String.raw`\s${name}\s*=\s*["'](?<value>[^"']*)`, 'iv').exec(tag)?.groups?.['value'];
}

/**
 * The image a page names for itself in `og:image` or `twitter:image`, whichever comes first.
 *
 * @param base - The page's address, which a relative image is read against.
 */
export function pageImage(html: string, base: string): string | null {
    for (const [tag] of html.matchAll(/<meta\s[^>]+>/giv)) {
        const names = [attributeOf(tag, 'property'), attributeOf(tag, 'name')];
        const content = attributeOf(tag, 'content') ?? '';
        if (names.some((name) => name === 'og:image' || name === 'twitter:image') && content !== '') {
            const address = webAddress(content, base);
            if (address !== null) {
                return address;
            }
        }
    }
    return null;
}

/** The icons a site's home page links, in the page's order. */
export function iconLinks(html: string, base: string): string[] {
    return [...html.matchAll(/<link\s[^>]+>/giv)].flatMap(([tag]) => {
        const address = /icon/iv.test(attributeOf(tag, 'rel') ?? '')
            ? webAddress(attributeOf(tag, 'href') ?? '', base)
            : null;
        return address === null ? [] : [address];
    });
}

/** What a site answered, up to `limit` bytes of it. `complete` is false when there was more. */
interface Answer {
    url: string;
    type: string;
    bytes: Uint8Array;
    complete: boolean;
}

/**
 * Asks for `url` and reads at most `limit` bytes. Null when what is there is not what is wanted.
 *
 * @throws when the site does not answer with it.
 */
async function fetched(url: string, agent: string, limit: number, accept: string): Promise<Answer | null> {
    const response = await fetch(url, {
        headers: { 'User-Agent': agent, accept },
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
        await response.body?.cancel();
        throw new Unsuccessful(response.status);
    }
    const type = (response.headers.get('Content-Type') ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
    // A podcast episode's link can be its audio file, which is not read at all.
    if (accept.startsWith('text/html') && !type.includes('html')) {
        await response.body?.cancel();
        return null;
    }
    return { url: response.url || url, type, ...(await readBody(response, limit)) };
}

/** What fetched() answers, or null when the site does not answer. */
async function ask(url: string, agent: string, limit: number, accept: string): Promise<Answer | null> {
    try {
        return await fetched(url, agent, limit, accept);
    } catch {
        return null;
    }
}

function asText(answer: Answer | null): string {
    return answer === null ? '' : new TextDecoder().decode(answer.bytes);
}

/** What a run's image lookups did. */
export interface ImageOutcome {
    /** Article pages asked, and how many named an image. */
    pagesAsked: number;
    imagesFound: number;
    /** Sites asked for an icon, and how many had one. */
    sitesAsked: number;
    iconsFound: number;
}

/**
 * Asks the article page of each item that made the cut for `username`, whose feed gave no image, for one. A page that
 * answers is asked once, whatever it says. Why one did not answer is kept with the item.
 */
async function lookUpImages(
    database: Orm,
    agent: string,
    username: string,
    now: Date,
): Promise<{ pagesAsked: number; imagesFound: number }> {
    const { item, score } = schema;
    const wanting = await database
        .select({ id: item.id, link: item.link, failures: item.imageFailures })
        .from(item)
        .innerJoin(score, scoreOf(username))
        .where(
            and(
                isShownTo(username, now),
                isNull(item.imageUrl),
                eq(item.imageLookedUp, false),
                // The runs of several users follow one another closely.
                or(eq(item.imageFailures, 0), lte(item.updatedAt, momentOf(new Date(now.getTime() - RETRY_MS)))),
            ),
        )
        .all();
    const found = await pooled(wanting, CONCURRENCY, async ({ id, link, failures }) => {
        const claimed = await database
            .update(item)
            .set({ imageLookedUp: true })
            .where(and(eq(item.id, id), eq(item.imageLookedUp, false)))
            .returning({ id: item.id });
        if (claimed.length === 0) {
            return null;
        }
        try {
            const page = await fetched(link, agent, PAGE_BYTES, 'text/html, application/xhtml+xml');
            const imageUrl = page === null ? null : pageImage(asText(page), page.url);
            if (imageUrl !== null || failures > 0) {
                await database.update(item).set({ imageUrl, imageError: null }).where(eq(item.id, id));
            }
            return imageUrl !== null;
        } catch (error) {
            const imageFailures = failures + 1;
            await database
                .update(item)
                .set({
                    imageError: error instanceof Error ? error.message : String(error),
                    imageFailures,
                    imageLookedUp: !mayPass(error) || imageFailures >= TRIES,
                })
                .where(eq(item.id, id));
            return false;
        }
    });
    return { pagesAsked: found.filter((one) => one !== null).length, imagesFound: found.filter(Boolean).length };
}

/** A site's icon as a data URL: the first its home page links that answers with an image, else its `/favicon.ico`. */
async function siteIcon(host: string, agent: string): Promise<string | null> {
    const home = `https://${host}/`;
    const page = await ask(home, agent, HOME_BYTES, 'text/html, application/xhtml+xml');
    const candidates = [...iconLinks(asText(page), page?.url ?? home), `${home}favicon.ico`];
    for (const url of new Set(candidates)) {
        const icon = await ask(url, agent, ICON_BYTES, 'image/*, */*;q=0.5');
        const named = new URL(url).pathname.endsWith('.ico');
        if (icon !== null && icon.complete && icon.bytes.length > 0 && (icon.type.startsWith('image/') || named)) {
            const type = icon.type.startsWith('image/') ? icon.type : 'image/x-icon';
            return `data:${type};base64,${icon.bytes.toBase64()}`;
        }
    }
    return null;
}

/** Fetches the icon of each site with an item that made the cut for `username`, and records a site that has none. */
async function lookUpIcons(
    database: Orm,
    agent: string,
    username: string,
    now: Date,
): Promise<{ sitesAsked: number; iconsFound: number }> {
    const { item, score, siteIcon: icons } = schema;
    const [shown, known] = await Promise.all([
        database
            .select({ link: item.link })
            .from(item)
            .innerJoin(score, scoreOf(username))
            .where(isShownTo(username, now))
            .all(),
        database.select({ host: icons.host }).from(icons).all(),
    ]);
    const have = new Set(known.map(({ host }) => host));
    const hosts = [...new Set(shown.map(({ link }) => new URL(link).host))].filter((host) => !have.has(host));
    const found = await pooled(hosts, CONCURRENCY, async (host) => {
        const dataUrl = await siteIcon(host, agent);
        await database.insert(icons).values({ host, dataUrl }).onConflictDoNothing();
        return dataUrl !== null;
    });
    return { sitesAsked: hosts.length, iconsFound: found.filter(Boolean).length };
}

/**
 * Finds the pictures that `username`'s reading view still lacks: article images, then site icons.
 *
 * @param agent - What the pipeline calls itself, from userAgent().
 */
export async function lookUpPictures(database: Orm, agent: string, username: string, now: Date): Promise<ImageOutcome> {
    return {
        ...(await lookUpImages(database, agent, username, now)),
        ...(await lookUpIcons(database, agent, username, now)),
    };
}
