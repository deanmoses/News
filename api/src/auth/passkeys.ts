import {
    type AuthenticationResponseJSON,
    type RegistrationResponseJSON,
    generateAuthenticationOptions,
    generateRegistrationOptions,
    verifyAuthenticationResponse,
    verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { AUTH_PREFIX, type AuthStatus, INVITE_BODY } from '@news/shared';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, orm, schema } from '../db';
import { parsedBody } from '../http/body';
import { cookie } from '../http/cookies';
import { failure, json } from '../http/responses';
import { sha256 } from './hash';
import { type SignedCookie, readSigned, sign } from './session';
import { isUser } from './users';

type AuthEnv = Pick<Env, 'DB' | 'LOCAL_ORIGINS' | 'SESSION_SECRET' | 'SITE_ORIGIN'>;

// __Host-: the browser takes this cookie only from this host, at Path=/, so a page on another host of the domain
// cannot set one for all of them under a longer path, which the browser would send first and the Worker read in its
// place.
const SESSION_COOKIE = '__Host-session';
const CHALLENGE_COOKIE = 'pk_challenge';
const SESSION = {
    name: SESSION_COOKIE,
    payload: valibot.object({ name: valibot.string(), iat: valibot.number() }),
} satisfies SignedCookie<valibot.GenericSchema>;
const CHALLENGE = {
    name: CHALLENGE_COOKIE,
    payload: valibot.object({ challenge: valibot.string() }),
} satisfies SignedCookie<valibot.GenericSchema>;
const SESSION_MS = 30 * 86_400_000;
// A session renewed on every request would set a cookie on every response; once a day is as good for staying logged in.
const RENEW_AFTER_MS = 86_400_000;
const INVALID_INVITE = 'This invite link is invalid, used or expired.';
const CHALLENGE_MS = 5 * 60_000;
// SimpleWebAuthn checks the rest of a passkey's answer, and throws on one that is malformed.
const PASSKEY_ANSWER = (value: unknown): boolean =>
    typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string';
const REGISTRATION = valibot.object({
    ...INVITE_BODY.entries,
    response: valibot.custom<RegistrationResponseJSON>(PASSKEY_ANSWER, 'Expected a passkey answer'),
});
const AUTHENTICATION = valibot.custom<AuthenticationResponseJSON>(PASSKEY_ANSWER, 'Expected a passkey answer');
const TO_BASE64URL = { alphabet: 'base64url', omitPadding: true } as const;
const FROM_BASE64URL = { alphabet: 'base64url' } as const;

/**
 * The site a request comes from, as a URL, or null when it is not one a passkey may be bound to or a write may come
 * from. The browser's Origin header names that site, and only the deployed site and local development's origins are
 * accepted; LOCAL_ORIGINS is empty when deployed. The dev script's --local-upstream keeps wrangler dev from rewriting
 * the header to the deployed hostname.
 */
export function requestSite(request: Request, env: AuthEnv): URL | null {
    const origin = request.headers.get('origin') ?? '';
    const allowed = [env.SITE_ORIGIN, ...env.LOCAL_ORIGINS.split(',')];
    return origin !== '' && allowed.includes(origin) ? new URL(origin) : null;
}

/** Ends the session by expiring its cookie. */
export function logout(): Response {
    return json({ username: null } satisfies AuthStatus, 200, {
        'set-cookie': cookie(SESSION_COOKIE, '', { maxAge: 0, path: '/' }),
    });
}

/**
 * The logged-in user's name, and once their session is a day old, a fresh one to set in its place, so a user who
 * keeps visiting stays logged in. Null for anyone else, one whose session is good but who is no longer a user included.
 *
 * @param meanwhile - Told whose the session says it is before the database is asked whether they are still a user, so
 * that reading for them need not wait. Nothing read there may be answered unless this then names them.
 */
export async function userSession(
    request: Request,
    env: AuthEnv,
    meanwhile?: (name: string) => void,
): Promise<{ name: string; renewal: string | null } | null> {
    const session = await readSigned(request, env, SESSION);
    if (session === null) {
        return null;
    }
    meanwhile?.(session.name);
    if (!(await isUser(env, session.name))) {
        return null;
    }
    const renewal = Date.now() - session.iat < RENEW_AFTER_MS ? null : await sessionCookie(env, session.name);
    return { name: session.name, renewal };
}

/** Whether the response sets or clears the session cookie itself, as logging in and out do. */
export function setsSession(response: Response): boolean {
    return response.headers.getSetCookie().some((header) => header.startsWith(`${SESSION_COOKIE}=`));
}

/** Whose passkey an invite would create, or a 404 once it is used, expired or never existed. */
export async function inviteStatus(request: Request, env: AuthEnv): Promise<Response> {
    const body = await parsedBody(request, INVITE_BODY);
    if ('response' in body) {
        return body.response;
    }
    const invite = await findInvite(env, body.output.token);
    return invite === null ? failure(404, INVALID_INVITE) : json({ username: invite.username });
}

export async function registerOptions(request: Request, env: AuthEnv, site: URL): Promise<Response> {
    const body = await parsedBody(request, INVITE_BODY);
    if ('response' in body) {
        return body.response;
    }
    const invite = await findInvite(env, body.output.token);
    if (!invite) {
        return failure(400, INVALID_INVITE);
    }
    const existing = await orm(env.DB)
        .select({ id: schema.passkey.credentialId, transports: schema.passkey.transports })
        .from(schema.passkey)
        .where(eq(schema.passkey.username, invite.username))
        .all();
    // The word is part of the id that passkeys already made are kept under, so it stays.
    const userId = await sha256(`reader:${invite.username}`);
    const options = await generateRegistrationOptions({
        rpName: 'Mo News',
        rpID: site.hostname,
        userName: invite.username,
        // Stable per user, so a new passkey from the same password manager replaces the old one there.
        userID: userId.slice(0, 16),
        attestationType: 'none',
        excludeCredentials: existing.map((credential) => ({
            id: credential.id,
            ...transportsOf(credential.transports),
        })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    });
    return json(options, 200, { 'set-cookie': await challengeCookie(env, options.challenge) });
}

export async function registerVerify(request: Request, env: AuthEnv, site: URL): Promise<Response> {
    const body = await parsedBody(request, REGISTRATION);
    if ('response' in body) {
        return body.response;
    }
    const { token, response } = body.output;
    const expectedChallenge = await readChallenge(request, env);
    if (expectedChallenge === null) {
        return failure(400, 'Login attempt expired; try again.');
    }
    const invite = await findInvite(env, token);
    if (!invite) {
        return failure(400, INVALID_INVITE);
    }

    const result = await unlessThrown(
        verifyRegistrationResponse({
            response,
            expectedChallenge,
            expectedOrigin: site.origin,
            expectedRPID: site.hostname,
            requireUserVerification: false,
        }),
    );
    if (result?.verified !== true) {
        return failure(400, 'Passkey could not be verified.');
    }

    // Claiming the invite first means a link used twice at once still yields one passkey.
    const claimed = await orm(env.DB)
        .update(schema.invite)
        .set({ usedAt: schema.NOW })
        .where(and(eq(schema.invite.tokenHash, invite.tokenHash), isNull(schema.invite.usedAt)))
        .run();
    if (claimed.meta.changes !== 1) {
        return failure(400, 'This invite link has already been used.');
    }

    const { credential } = result.registrationInfo;
    await orm(env.DB)
        .insert(schema.passkey)
        .values({
            credentialId: credential.id,
            username: invite.username,
            publicKey: credential.publicKey.toBase64(TO_BASE64URL),
            counter: credential.counter,
            transports: credential.transports ?? null,
        });
    console.info({ event: 'passkey_registered', username: invite.username });
    return loggedIn(env, invite.username);
}

export async function loginOptions(env: AuthEnv, site: URL): Promise<Response> {
    const options = await generateAuthenticationOptions({ rpID: site.hostname, userVerification: 'preferred' });
    return json(options, 200, { 'set-cookie': await challengeCookie(env, options.challenge) });
}

export async function loginVerify(request: Request, env: AuthEnv, site: URL): Promise<Response> {
    const body = await parsedBody(request, AUTHENTICATION);
    if ('response' in body) {
        return body.response;
    }
    const response = body.output;
    const expectedChallenge = await readChallenge(request, env);
    if (expectedChallenge === null) {
        return failure(400, 'Login attempt expired; try again.');
    }
    const database = orm(env.DB);
    const passkey = await database
        .select()
        .from(schema.passkey)
        .where(eq(schema.passkey.credentialId, response.id))
        .get();
    if (!passkey) {
        return failure(401, 'This passkey is not registered here.');
    }

    const result = await unlessThrown(
        verifyAuthenticationResponse({
            response,
            expectedChallenge,
            expectedOrigin: site.origin,
            expectedRPID: site.hostname,
            requireUserVerification: false,
            credential: {
                id: response.id,
                publicKey: Uint8Array.fromBase64(passkey.publicKey, FROM_BASE64URL),
                counter: passkey.counter,
                ...transportsOf(passkey.transports),
            },
        }),
    );
    if (result?.verified !== true) {
        return failure(401, 'Passkey could not be verified.');
    }
    // Only after verifying, so a request without a valid signature writes nothing.
    const spent = await spendChallenge(database, expectedChallenge);
    if (spent.meta.changes !== 1) {
        console.warn({ event: 'passkey_replayed', username: passkey.username });
        return failure(401, 'Passkey could not be verified.');
    }
    await database
        .update(schema.passkey)
        .set({ counter: result.authenticationInfo.newCounter, lastUsedAt: schema.NOW })
        .where(eq(schema.passkey.credentialId, response.id));
    console.info({ event: 'user_logged_in', username: passkey.username });
    return loggedIn(env, passkey.username);
}

/**
 * Records a login challenge as used, changing no row if it already was, and forgets the spent challenges whose cookies
 * have expired, which can no longer be replayed. Logins are rare, so clearing up here needs no schedule.
 */
async function spendChallenge(database: Orm, challenge: string): Promise<D1Result> {
    const { spentChallenge } = schema;
    await database.delete(spentChallenge).where(lt(spentChallenge.expiresAt, new Date().toISOString()));
    return database
        .insert(spentChallenge)
        .values({ challenge, expiresAt: new Date(Date.now() + CHALLENGE_MS).toISOString() })
        .onConflictDoNothing()
        .run();
}

/**
 * The verification's result, or null if SimpleWebAuthn threw, as it does for most mismatches: another challenge, origin
 * or RP ID, or a sign count that went backwards. Its messages name what the server expected, so they go to the log
 * rather than the response.
 */
async function unlessThrown<T>(verification: Promise<T>): Promise<T | null> {
    try {
        return await verification;
    } catch (error) {
        console.warn({ event: 'passkey_rejected', error: String(error) });
        return null;
    }
}

/** The stored transports, as the optional field SimpleWebAuthn takes: absent rather than null when unknown. */
function transportsOf(stored: string[] | null): { transports?: string[] } {
    return stored === null ? {} : { transports: stored };
}

async function loggedIn(env: AuthEnv, name: string): Promise<Response> {
    const headers = new Headers();
    headers.append('set-cookie', await sessionCookie(env, name));
    headers.append('set-cookie', cookie(CHALLENGE_COOKIE, '', { maxAge: 0, path: `${AUTH_PREFIX}/` }));
    return Response.json({ username: name } satisfies AuthStatus, { headers });
}

async function sessionCookie(env: AuthEnv, name: string): Promise<string> {
    const now = Date.now();
    const session = await sign(env, { name, iat: now, exp: now + SESSION_MS });
    return cookie(SESSION_COOKIE, session, { maxAge: SESSION_MS / 1000, path: '/' });
}

async function findInvite(env: AuthEnv, token: string): Promise<{ tokenHash: string; username: string } | null> {
    const tokenDigest = await sha256(token);
    const tokenHash = tokenDigest.toHex();
    const invite = await orm(env.DB)
        .select({ tokenHash: schema.invite.tokenHash, username: schema.invite.username })
        .from(schema.invite)
        .where(
            and(
                eq(schema.invite.tokenHash, tokenHash),
                isNull(schema.invite.usedAt),
                gt(schema.invite.expiresAt, schema.NOW),
            ),
        )
        .get();
    return invite ?? null;
}

async function challengeCookie(env: AuthEnv, challenge: string): Promise<string> {
    const value = await sign(env, { challenge, exp: Date.now() + CHALLENGE_MS });
    return cookie(CHALLENGE_COOKIE, value, { maxAge: CHALLENGE_MS / 1000, path: `${AUTH_PREFIX}/` });
}

async function readChallenge(request: Request, env: AuthEnv): Promise<string | null> {
    const payload = await readSigned(request, env, CHALLENGE);
    return payload?.challenge ?? null;
}
