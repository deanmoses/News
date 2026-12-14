// What every request the pipeline makes of a site shares: the name it gives, and a limit on how much it reads.

/** What the pipeline calls itself to the sites it asks, with where to find out what it is. Never a browser's name. */
export function userAgent(siteOrigin: string): string {
    return `NewsReader/1.0 (a personal feed reader; +${siteOrigin})`;
}

/** A response's body up to `limit` bytes. `complete` is false when there was more, which is left unread. */
export async function readBody(response: Response, limit: number): Promise<{ bytes: Uint8Array; complete: boolean }> {
    if (response.body === null) {
        return { bytes: new Uint8Array(), complete: true };
    }
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const read: { done: boolean; value?: unknown } = await reader.read();
        if (read.done || !(read.value instanceof Uint8Array)) {
            break;
        }
        parts.push(read.value);
        size += read.value.length;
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
    return { bytes: bytes.subarray(0, limit), complete: size <= limit };
}
