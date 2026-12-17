import { askSite } from './http';

// Asks a site for its feed, and only for a copy newer than the one already collected.

/** How long a feed gets to answer. */
const FETCH_TIMEOUT_MS = 25_000;
/** A feed larger than this is not read: twice the largest a source has had. Six are read at once in 128 MB. */
const MAX_FEED_BYTES = 10_000_000;

/** What a site gives a copy of a feed to tell it from the next: its `ETag` and `Last-Modified` headers, as sent. */
export interface Validators {
    etag: string | null;
    lastModified: string | null;
}

/**
 * The feed as text with its validators and the address it came from in the end, after any redirect, or word that the copy
 * already collected is still the feed.
 */
export type Fetched = { changed: true; xml: string; url: string; validators: Validators } | { changed: false };

/** The text of `bytes` in the encoding the XML declares, else the one the site names, else UTF-8. */
function decode(bytes: Uint8Array, contentType: string): string {
    const declared =
        /^\s*<\?xml[^>]*\sencoding=["'](?<name>[\w\-]+)["']/v.exec(
            new TextDecoder('latin1').decode(bytes.subarray(0, 200)),
        )?.groups?.['name'] ?? /charset=["']?(?<name>[\w\-]+)/iv.exec(contentType)?.groups?.['name'];
    try {
        return new TextDecoder(declared ?? 'utf8').decode(bytes);
    } catch {
        // A name TextDecoder does not know.
        return new TextDecoder().decode(bytes);
    }
}

/**
 * Fetches a feed. Throws when the site does not answer with it; a site that refuses automated requests is left alone.
 * Throws too for a feed larger than MAX_FEED_BYTES, so that one cannot take the whole run's memory.
 *
 * @param known - The validators of the copy already collected, when the site need only send a newer one.
 */
export async function fetchFeed(url: string, agent: string, known?: Validators): Promise<Fetched> {
    const answer = await askSite(url, {
        agent,
        timeoutMs: FETCH_TIMEOUT_MS,
        maxBytes: MAX_FEED_BYTES,
        headers: {
            accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8',
            ...(typeof known?.etag === 'string' ? { 'If-None-Match': known.etag } : {}),
            ...(typeof known?.lastModified === 'string' ? { 'If-Modified-Since': known.lastModified } : {}),
        },
    });
    if (answer === null) {
        return { changed: false };
    }
    const { bytes, complete, headers } = answer;
    if (!complete) {
        throw new Error(`Larger than ${String(MAX_FEED_BYTES / 1_000_000)} MB`);
    }
    return {
        changed: true,
        xml: decode(bytes, headers.get('Content-Type') ?? ''),
        url: answer.url,
        validators: { etag: headers.get('ETag'), lastModified: headers.get('Last-Modified') },
    };
}
