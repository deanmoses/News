// The one way to ask an outside site for anything: under the pipeline's own name, for so long, and reading no more than so much.

/** What the pipeline calls itself to the sites it asks, with where to find out what it is. Never a browser's name. */
export function userAgent(siteOrigin: string): string {
    return `NewsReader/1.0 (a personal feed reader; +${siteOrigin})`;
}

/** Statuses of 4xx that may go better when the request is made again. */
const PASSING: ReadonlySet<number> = new Set([408, 425, 429]);

/** What is thrown when a site answers a request with a status that is not a success. */
class Unsuccessful extends Error {
    readonly status: number;

    constructor(status: number) {
        super(`HTTP ${String(status)}`);
        this.status = status;
    }
}

/** Whether what kept a site from answering may pass by itself. A refusal, such as 403 or 404, does not. */
export function mayPass(error: unknown): boolean {
    return !(error instanceof Unsuccessful) || error.status >= 500 || PASSING.has(error.status);
}

/** A response's body up to `limit` bytes. `complete` is false when there was more, which is left unread. */
async function readBody(response: Response, limit: number): Promise<{ bytes: Uint8Array; complete: boolean }> {
    if (response.body === null) {
        return { bytes: new Uint8Array(), complete: true };
    }
    const body: ReadableStream<unknown> = response.body;
    const parts: Uint8Array[] = [];
    let size = 0;
    // Leaving the loop early cancels the rest of the body.
    for await (const part of body) {
        if (!(part instanceof Uint8Array)) {
            break;
        }
        parts.push(part);
        size += part.length;
        if (size > limit) {
            break;
        }
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
        bytes.set(part, offset);
        offset += part.length;
    }
    return { bytes: bytes.subarray(0, limit), complete: size <= limit };
}

/** How a site is asked. */
interface Asking {
    /** What the pipeline calls itself, from userAgent(). */
    agent: string;
    /** How long the whole answer may take. */
    timeoutMs: number;
    /** How much of the answer is read. A Worker has 128 MB for all it does at once. */
    maxBytes: number;
    headers?: Record<string, string>;
    /** Whether an answer with these headers is worth reading. Every one is, without it. */
    isWanted?: (headers: Headers) => boolean;
}

/** What a site answered, up to `maxBytes` of it. `complete` is false when there was more. */
export interface Answer {
    /** The address it came from in the end, after any redirect. */
    url: string;
    headers: Headers;
    bytes: Uint8Array;
    complete: boolean;
}

/**
 * Asks a site for what is at `url`. Null when there is nothing to read: it has nothing newer than the copy `headers` names, or
 * the answer is not wanted.
 *
 * @throws when the site refuses, which is never worked around, fails or takes too long.
 */
export async function askSite(
    url: string,
    { agent, timeoutMs, maxBytes, headers = {}, isWanted = () => true }: Asking,
): Promise<Answer | null> {
    const response = await fetch(url, {
        headers: { ...headers, 'User-Agent': agent },
        signal: AbortSignal.timeout(timeoutMs),
    });
    const isSame = response.status === 304;
    if (isSame || !response.ok || !isWanted(response.headers)) {
        await response.body?.cancel();
        if (isSame || response.ok) {
            return null;
        }
        throw new Unsuccessful(response.status);
    }
    return { url: response.url || url, headers: response.headers, ...(await readBody(response, maxBytes)) };
}
