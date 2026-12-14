import { and, eq, gte, isNull } from 'drizzle-orm';
import { decodeHTML } from 'entities';
import { type Orm, schema } from '../db';
import { KEEP } from '../page/layout';
import { pooled } from './pool';

// Pictures for the items the page can show, as the Python prototype found them: an article's own image from its page
// when its feed gave none, and each site's icon. Every page and site is asked once, whatever it answers, and always
// under the pipeline's own name: a site that refuses automated requests gets a plain tile.

/** Requests in flight at once: as many connections as a Worker may have open. */
const CONCURRENCY = 6;
/** How long a page or an icon gets to answer. */
const TIMEOUT_MS = 12_000;
/** How much of an article page is read for its image. */
const PAGE_BYTES = 1_500_000;
/** How much of a site's home page is read for its icon. */
const HOME_BYTES = 400_000;
/** An icon larger than this is not kept. */
const ICON_BYTES = 200_000;

/** `url` against `base` as a web address, or null when it is not one. */
function webAddress(url: string, base: string): string | null {
    const resolved = URL.parse(decodeHTML(url).trim(), base);
    return resolved !== null && /^https?:$/v.test(resolved.protocol) ? resolved.href : null;
}

/** What a tag's attribute holds, undecoded. */
function attributeOf(tag: string, name: string): string | undefined {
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

/** Asks for `url` and reads at most `limit` bytes. Null when the site does not answer with it. */
async function ask(url: string, agent: string, limit: number, accept: string): Promise<Answer | null> {
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': agent, accept },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const type = (response.headers.get('Content-Type') ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
        // A podcast episode's link can be its audio file, which is not read at all.
        const wanted = response.ok && (!accept.startsWith('text/html') || type.includes('html'));
        if (!wanted || response.body === null) {
            await response.body?.cancel();
            return null;
        }
        const reader = response.body.getReader();
        const parts: Uint8Array[] = [];
        let size = 0;
        for (;;) {
            const read: ReadableStreamReadResult<unknown> = await reader.read();
            const value = read.done ? undefined : read.value;
            if (!(value instanceof Uint8Array)) {
                break;
            }
            parts.push(value);
            size += value.length;
            if (size > limit) {
                await reader.cancel();
                break;
            }
        }
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const part of parts) {
            bytes.set(part, offset);
            offset += part.length;
        }
        return { url: response.url || url, type, bytes: bytes.subarray(0, limit), complete: size <= limit };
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
 * Asks the article page of each item the page can show, whose feed gave no image, for one. Each page is asked once:
 * the item is marked as looked up whatever came back.
 */
async function lookUpImages(database: Orm, agent: string): Promise<{ pagesAsked: number; imagesFound: number }> {
    const { item, score } = schema;
    const wanting = await database
        .select({ id: item.id, link: item.link })
        .from(item)
        .innerJoin(score, eq(score.itemId, item.id))
        .where(and(gte(score.score, KEEP), isNull(item.imageUrl), eq(item.imageLookedUp, false)))
        .all();
    const found = await pooled(wanting, CONCURRENCY, async ({ id, link }) => {
        const page = await ask(link, agent, PAGE_BYTES, 'text/html, application/xhtml+xml');
        const imageUrl = page === null ? null : pageImage(asText(page), page.url);
        await database.update(item).set({ imageUrl, imageLookedUp: true }).where(eq(item.id, id));
        return imageUrl !== null;
    });
    return { pagesAsked: wanting.length, imagesFound: found.filter(Boolean).length };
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

/** Fetches the icon of each site the page can show an item from, once per site, and records a site that has none. */
async function lookUpIcons(database: Orm, agent: string): Promise<{ sitesAsked: number; iconsFound: number }> {
    const { item, score, siteIcon: icons } = schema;
    const [shown, known] = await Promise.all([
        database
            .select({ link: item.link })
            .from(item)
            .innerJoin(score, eq(score.itemId, item.id))
            .where(gte(score.score, KEEP))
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
 * Finds the pictures the page still lacks: article images, then site icons.
 *
 * @param agent - What the pipeline calls itself, from userAgent().
 */
export async function lookUpPictures(database: Orm, agent: string): Promise<ImageOutcome> {
    return { ...(await lookUpImages(database, agent)), ...(await lookUpIcons(database, agent)) };
}
