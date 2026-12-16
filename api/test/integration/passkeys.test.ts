import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { SoftwareAuthenticator } from '../authenticator';
import { ORIGIN, call } from '../helpers';

const TOKEN = 'invite-token';
/** Where `vite dev` serves the app, in front of the Worker. */
const VITE_ORIGIN = 'http://localhost:5173';
const DAY_MS = 86_400_000;

/** Stores an invite for `username`, as api/scripts/invite.ts does: the user if new, and only the hash of the token. */
async function invite(username: string, expiresAt = new Date(Date.now() + DAY_MS), token = TOKEN): Promise<void> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    await orm(env.DB).insert(schema.user).values({ username }).onConflictDoNothing();
    await orm(env.DB)
        .insert(schema.invite)
        .values({ tokenHash: new Uint8Array(digest).toHex(), username, expiresAt: expiresAt.toISOString() });
}

/** A browser on a local dev origin: it sends the Origin header and keeps the cookies the Worker sets. */
class Browser {
    readonly origin: string;
    private readonly cookies = new Map<string, string>();

    constructor(origin = ORIGIN) {
        this.origin = origin;
    }

    async post(path: string, body?: unknown): Promise<Response> {
        const response = await call(path, {
            method: 'POST',
            headers: { origin: this.origin, 'content-type': 'application/json', cookie: this.cookieHeader() },
            ...(body !== undefined && { body: JSON.stringify(body) }),
        });
        for (const header of response.headers.getSetCookie()) {
            const [pair = ''] = header.split(';', 1);
            const [name = '', value = ''] = pair.split('=', 2);
            if (value === '') {
                this.cookies.delete(name);
            } else {
                this.cookies.set(name, value);
            }
        }
        return response;
    }

    /** Who the Worker says is logged in with this browser's cookies. */
    async username(): Promise<string | null> {
        const response = await call('/api/auth/status', { headers: { cookie: this.cookieHeader() } });
        const { username } = await response.json<{ username: string | null }>();
        return username;
    }

    /** Another browser holding the same cookies, as someone who copied them would. */
    copy(): Browser {
        const other = new Browser(this.origin);
        for (const [name, value] of this.cookies) {
            other.cookies.set(name, value);
        }
        return other;
    }

    private cookieHeader(): string {
        return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    }
}

async function challenge(options: Response): Promise<string> {
    const { challenge: value } = await options.json<{ challenge: string }>();
    return value;
}

async function register(browser: Browser, authenticator: SoftwareAuthenticator, token = TOKEN): Promise<Response> {
    const options = await browser.post('/api/auth/register/options', { token });
    const response = await authenticator.register(browser.origin, await challenge(options));
    return browser.post('/api/auth/register/verify', { token, response });
}

async function logIn(browser: Browser, authenticator: SoftwareAuthenticator): Promise<Response> {
    const options = await browser.post('/api/auth/login/options');
    return browser.post('/api/auth/login/verify', await authenticator.assert(browser.origin, await challenge(options)));
}

async function storedPasskeys(): Promise<(typeof schema.passkey.$inferSelect)[]> {
    return orm(env.DB).select().from(schema.passkey).all();
}

describe('checking an invite before using it', () => {
    it('names the user a live invite is for', async () => {
        await invite('ada');
        const response = await new Browser().post('/api/auth/invite', { token: TOKEN });

        await expect(response.json()).resolves.toStrictEqual({ username: 'ada' });
    });

    it('refuses an invite already used', async () => {
        await invite('ada');
        await register(new Browser(), await SoftwareAuthenticator.create());
        const response = await new Browser().post('/api/auth/invite', { token: TOKEN });

        expect(response.status).toBe(404);
        await expect(response.json()).resolves.toStrictEqual({
            errorMessage: 'This invite link is invalid, used or expired.',
        });
    });

    it.each([
        { name: 'an expired invite', expiresAt: new Date(Date.now() - 1000), token: TOKEN },
        { name: 'an unknown token', expiresAt: new Date(Date.now() + DAY_MS), token: 'not-a-real-invite' },
    ])('refuses $name', async ({ expiresAt, token }) => {
        await invite('ada', expiresAt);
        const response = await new Browser().post('/api/auth/invite', { token });

        expect(response.status).toBe(404);
    });
});

describe('registering a passkey through an invite', () => {
    it('stores the passkey for the invited user and logs them in', async () => {
        await invite('ada');
        const browser = new Browser();
        const authenticator = await SoftwareAuthenticator.create();
        const response = await register(browser, authenticator);

        await expect(response.json()).resolves.toStrictEqual({ username: 'ada' });
        await expect(browser.username()).resolves.toBe('ada');
        await expect(storedPasskeys()).resolves.toMatchObject([
            { credentialId: authenticator.id, username: 'ada', counter: 0, transports: ['internal'] },
        ]);
    });

    it('uses the invite up', async () => {
        await invite('ada');
        await register(new Browser(), await SoftwareAuthenticator.create());
        const again = await new Browser().post('/api/auth/register/options', { token: TOKEN });

        expect(again.status).toBe(400);
    });

    it('yields one passkey when the invite is used twice at once', async () => {
        await invite('ada');
        const attempts = await Promise.all(
            Array.from({ length: 2 }, async () => {
                const browser = new Browser();
                const options = await browser.post('/api/auth/register/options', { token: TOKEN });
                return { browser, challenge: await challenge(options) };
            }),
        );
        const responses = await Promise.all(
            attempts.map(async ({ browser, challenge: value }) => {
                const authenticator = await SoftwareAuthenticator.create();
                const response = await authenticator.register(ORIGIN, value);
                return browser.post('/api/auth/register/verify', { token: TOKEN, response });
            }),
        );

        expect(responses.map((response) => response.status).toSorted((first, second) => first - second)).toStrictEqual([
            200, 400,
        ]);
        await expect(storedPasskeys()).resolves.toHaveLength(1);
    });

    it('refuses an answer to another challenge, without saying why', async () => {
        await invite('ada');
        const browser = new Browser();
        await browser.post('/api/auth/register/options', { token: TOKEN });
        const authenticator = await SoftwareAuthenticator.create();
        const response = await browser.post('/api/auth/register/verify', {
            token: TOKEN,
            response: await authenticator.register(ORIGIN, 'another-challenge'),
        });

        expect(response.status).toBe(400);
        await expect(response.json()).resolves.toStrictEqual({ errorMessage: 'Passkey could not be verified.' });
        await expect(storedPasskeys()).resolves.toStrictEqual([]);
    });

    it('refuses an expired invite', async () => {
        await invite('ada', new Date(Date.now() - 1000));
        const response = await new Browser().post('/api/auth/register/options', { token: TOKEN });

        expect(response.status).toBe(400);
    });
});

describe('logging in with a passkey', () => {
    let authenticator: SoftwareAuthenticator;

    // Two users, so a login has to pick out the right one.
    beforeEach(async () => {
        await invite('ada');
        await invite('grace', undefined, 'another-invite-token');
        authenticator = await SoftwareAuthenticator.create();
        await register(new Browser(), await SoftwareAuthenticator.create());
        await register(new Browser(), authenticator, 'another-invite-token');
    });

    it('logs in the user it was registered to, and records its use', async () => {
        const browser = new Browser();
        const response = await logIn(browser, authenticator);
        const used = await orm(env.DB)
            .select({
                username: schema.passkey.username,
                counter: schema.passkey.counter,
                lastUsedAt: schema.passkey.lastUsedAt,
            })
            .from(schema.passkey)
            .where(eq(schema.passkey.credentialId, authenticator.id))
            .get();

        await expect(response.json()).resolves.toStrictEqual({ username: 'grace' });
        await expect(browser.username()).resolves.toBe('grace');
        expect(used).toStrictEqual({ username: 'grace', counter: 1, lastUsedAt: expect.any(String) });
        expect(response.headers.getSetCookie()).toContainEqual(
            expect.stringMatching(/^__Host-session=[^;]+;.*\bSameSite=Strict\b/v),
        );
    });

    it('refuses a passkey registered nowhere', async () => {
        const browser = new Browser();
        const response = await logIn(browser, await SoftwareAuthenticator.create());

        expect(response.status).toBe(401);
        await expect(browser.username()).resolves.toBeNull();
    });

    it("refuses another key's signature under the registered passkey's id", async () => {
        const browser = new Browser();
        const options = await browser.post('/api/auth/login/options');
        const impostor = await SoftwareAuthenticator.create();
        const forged = await impostor.assert(ORIGIN, await challenge(options));
        const response = await browser.post('/api/auth/login/verify', {
            ...forged,
            id: authenticator.id,
            rawId: authenticator.id,
        });

        expect(response.status).toBe(401);
        await expect(browser.username()).resolves.toBeNull();
    });

    it('refuses an answer to the challenge of an earlier login attempt', async () => {
        const browser = new Browser();
        const earlier = await challenge(await browser.post('/api/auth/login/options'));
        await browser.post('/api/auth/login/options');
        const response = await browser.post('/api/auth/login/verify', await authenticator.assert(ORIGIN, earlier));

        expect(response.status).toBe(401);
        await expect(response.json()).resolves.toStrictEqual({ errorMessage: 'Passkey could not be verified.' });
        await expect(browser.username()).resolves.toBeNull();
    });

    it('refuses a login without the challenge cookie from its own options call', async () => {
        const options = await new Browser().post('/api/auth/login/options');
        const assertion = await authenticator.assert(ORIGIN, await challenge(options));
        const browser = new Browser();
        const response = await browser.post('/api/auth/login/verify', assertion);

        expect(response.status).toBe(400);
        await expect(browser.username()).resolves.toBeNull();
    });

    // Someone who copied both the assertion and the challenge cookie, within the cookie's five minutes.
    it.each([
        { what: 'counts its uses', counts: true },
        { what: 'reports a sign count of 0 every time', counts: false },
    ])('refuses a login replayed with its challenge cookie, from a passkey that $what', async ({ counts }) => {
        const passkey = await SoftwareAuthenticator.create({ counts });
        await invite('edsger', undefined, 'third-invite-token');
        await register(new Browser(), passkey, 'third-invite-token');
        const browser = new Browser();
        const options = await browser.post('/api/auth/login/options');
        const assertion = await passkey.assert(ORIGIN, await challenge(options));
        const thief = browser.copy();
        const first = await browser.post('/api/auth/login/verify', assertion);
        const replayed = await thief.post('/api/auth/login/verify', assertion);

        expect(first.status).toBe(200);
        expect(replayed.status).toBe(401);
        await expect(thief.username()).resolves.toBeNull();
    });
});

describe('passkeys in local development', () => {
    it('creates and uses a passkey from the app as vite dev serves it', async () => {
        await invite('ada');
        const authenticator = await SoftwareAuthenticator.create();
        await register(new Browser(VITE_ORIGIN), authenticator);
        const browser = new Browser(VITE_ORIGIN);
        const response = await logIn(browser, authenticator);

        await expect(response.json()).resolves.toStrictEqual({ username: 'ada' });
    });
});

describe('a malformed invite check', () => {
    it.each([
        { name: 'a body that is not JSON', body: 'not json' },
        { name: 'a body without a token', body: '{}' },
    ])('refuses $name with a 400', async ({ body }) => {
        const response = await call('/api/auth/invite', {
            method: 'POST',
            headers: { origin: ORIGIN, 'content-type': 'application/json' },
            body,
        });

        expect(response.status).toBe(400);
    });
});
