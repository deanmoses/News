const ENCODER = new TextEncoder();

/**
 * The SHA-256 of a text. An invite's token and an access token are stored as this in hex, so that neither can be read
 * back from the database.
 */
export async function sha256(text: string): Promise<Uint8Array> {
    return new Uint8Array(await crypto.subtle.digest('SHA-256', ENCODER.encode(text)));
}
