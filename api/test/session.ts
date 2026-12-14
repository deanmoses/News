import { TEST_VARS } from './vars';

const ENCODER = new TextEncoder();
const TO_BASE64URL = { alphabet: 'base64url', omitPadding: true } as const;

/**
 * A session cookie signed the way the Worker signs one, built independently of src/auth/session.ts so a change to the
 * cookie format fails a test. By default a session just logged in, which the Worker has no reason to renew.
 */
export async function readerCookie(
    name = 'ada',
    signedAt = Date.now(),
    expiresAt = signedAt + 30 * 86_400_000,
    secret = TEST_VARS.SESSION_SECRET,
): Promise<string> {
    const body = ENCODER.encode(JSON.stringify({ name, iat: signedAt, exp: expiresAt })).toBase64(TO_BASE64URL);
    const key = await crypto.subtle.importKey('raw', ENCODER.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
        'sign',
    ]);
    const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, ENCODER.encode(body)));
    return `__Host-session=${body}.${signature.toBase64(TO_BASE64URL)}`;
}
