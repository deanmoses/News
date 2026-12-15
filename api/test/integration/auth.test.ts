import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { ORIGIN, call, callAsReader } from '../helpers';
import { readerCookie } from '../session';

const DAY = 86_400_000;

beforeEach(async () => {
    await orm(env.DB).insert(schema.user).values({ username: 'ada' });
});

describe('session', () => {
    it('reports nobody without a cookie', async () => {
        const response = await call('/api/auth/status');

        await expect(response.json()).resolves.toStrictEqual({ reader: null });
        expect(response.headers.get('set-cookie')).toBeNull();
    });

    it('reports the reader with a signed cookie', async () => {
        const response = await callAsReader('/api/auth/status');

        await expect(response.json()).resolves.toStrictEqual({ reader: 'ada' });
    });

    it('reads its own session past a cookie another host of the domain planted under a longer path', async () => {
        // The browser sends the longer path's cookie first. It cannot take one named __Host- from another host.
        const planted = 'session=junk';
        const response = await call('/api/auth/status', { headers: { cookie: `${planted}; ${await readerCookie()}` } });

        await expect(response.json()).resolves.toStrictEqual({ reader: 'ada' });
    });

    it('rejects a tampered cookie', async () => {
        const cookie = await readerCookie();
        const tampered = cookie.replace(/.(?=\.[^.]+$)/v, 'x');
        const response = await call('/api/auth/status', { headers: { cookie: tampered } });

        await expect(response.json()).resolves.toStrictEqual({ reader: null });
    });

    it('rejects a cookie signed with another secret', async () => {
        const cookie = await readerCookie('ada', Date.now(), Date.now() + DAY, 'another-secret');
        const response = await call('/api/auth/status', { headers: { cookie } });

        await expect(response.json()).resolves.toStrictEqual({ reader: null });
    });

    it('rejects an expired cookie', async () => {
        const cookie = await readerCookie('ada', Date.now() - 31 * DAY, Date.now() - 1);
        const response = await call('/api/auth/status', { headers: { cookie } });

        await expect(response.json()).resolves.toStrictEqual({ reader: null });
        expect(response.headers.get('set-cookie')).toBeNull();
    });

    it('clears the cookie on logout', async () => {
        const response = await call('/api/auth/logout', { method: 'POST', headers: { origin: ORIGIN } });

        expect(response.headers.get('set-cookie')).toMatch(/^__Host-session=; Max-Age=0;/v);
    });
});

describe('session renewal', () => {
    it('leaves a session signed less than a day ago alone', async () => {
        const cookie = await readerCookie('ada', Date.now() - DAY / 2);
        const response = await call('/api/auth/status', { headers: { cookie } });

        expect(response.headers.get('set-cookie')).toBeNull();
    });

    it('answers a session signed more than a day ago with a fresh 30-day one', async () => {
        const cookie = await readerCookie('ada', Date.now() - DAY - 60_000);
        const response = await call('/api/auth/status', { headers: { cookie } });
        const renewed = response.headers.get('set-cookie') ?? '';
        const [value = ''] = renewed.split(';', 1);
        const status = await call('/api/auth/status', { headers: { cookie: value } });

        expect(renewed).toMatch(/^__Host-session=[^;]+; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Strict$/v);
        await expect(status.json()).resolves.toStrictEqual({ reader: 'ada' });
    });

    it('lets logout clear an old session rather than renew it', async () => {
        const cookie = await readerCookie('ada', Date.now() - 28 * DAY);
        const response = await call('/api/auth/logout', { method: 'POST', headers: { origin: ORIGIN, cookie } });

        expect(response.headers.getSetCookie()).toStrictEqual([expect.stringMatching(/^__Host-session=; Max-Age=0;/v)]);
    });
});

describe('passkey endpoints', () => {
    it('refuses a request without an allowed Origin', async () => {
        const missing = await call('/api/auth/login/options', { method: 'POST' });
        const foreign = await call('/api/auth/login/options', {
            method: 'POST',
            headers: { origin: 'https://evil.example' },
        });

        expect(missing.status).toBe(403);
        expect(foreign.status).toBe(403);
    });

    it("accepts the site's own origin", async () => {
        const response = await call('/api/auth/login/options', {
            method: 'POST',
            headers: { origin: env.SITE_ORIGIN },
        });
        const options = await response.json<{ rpId: string }>();

        expect(response.status).toBe(200);
        expect(options.rpId).toBe(new URL(env.SITE_ORIGIN).hostname);
    });

    it('issues login options bound to the Origin host, with a challenge cookie', async () => {
        const response = await call('/api/auth/login/options', { method: 'POST', headers: { origin: ORIGIN } });
        const options = await response.json<{ rpId: string; challenge: string }>();

        expect(response.status).toBe(200);
        expect(options.rpId).toBe('localhost');
        expect(options.challenge).not.toBe('');
        expect(response.headers.get('set-cookie')).toMatch(/^pk_challenge=.+SameSite=Strict$/v);
    });

    it('refuses a page on localhost where no local origins are listed, as when deployed', async () => {
        const response = await call(
            `${env.SITE_ORIGIN}/api/auth/login/options`,
            { method: 'POST', headers: { origin: ORIGIN } },
            { LOCAL_ORIGINS: '' },
        );

        expect(response.status).toBe(403);
    });
});

// No route under /api/ but health and login exists yet, so these ask for one that does not: the guard answers before
// the Worker would say so.
describe('everything else under /api/', () => {
    it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])('refuses a %s without a session', async (method) => {
        const response = await call('/api/anything', { method });

        expect(response.status).toBe(401);
        await expect(response.json()).resolves.toStrictEqual({ errorMessage: 'Unauthorized' });
        expect(response.headers.get('cache-control')).toBe('private, no-cache');
    });

    it('lets the reader through, to a 404 where there is no such route', async () => {
        const response = await callAsReader('/api/anything');

        expect(response.status).toBe(404);
    });

    it('leaves the health check open', async () => {
        const response = await call('/api/health');

        expect(response.status).toBe(200);
    });

    it("lets the reader's write through from the site's own pages and from a script, which sends no Origin", async () => {
        const fromPage = await callAsReader('/api/anything', { method: 'POST', headers: { origin: ORIGIN } });
        const fromScript = await callAsReader('/api/anything', { method: 'POST' });

        expect(fromPage.status).toBe(404);
        expect(fromScript.status).toBe(404);
    });

    it.each([
        { from: 'a page on another host of the domain', origin: 'https://www.deanmoses.com' },
        { from: 'a page whose origin the browser hides', origin: 'null' },
    ])("refuses the reader's write from $from", async ({ origin }) => {
        const response = await callAsReader('/api/anything', { method: 'POST', headers: { origin } });

        expect(response.status).toBe(403);
    });

    it("answers the reader's read whatever page asks, since the browser keeps the answer from other sites", async () => {
        const response = await callAsReader('/api/anything', { headers: { origin: 'https://www.deanmoses.com' } });

        expect(response.status).toBe(404);
    });
});
