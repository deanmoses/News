import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { call } from '../helpers';

/** The app's files, in place of the build the real binding serves. */
const ASSETS: Fetcher = {
    fetch: async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }),
    connect: () => {
        throw new Error('The Worker opens no socket to its assets');
    },
};

describe('plain HTTP', () => {
    it.each(['/', '/api/health', '/login?next=%2F'])('is redirected to HTTPS when deployed: %s', async (path) => {
        const response = await call(`http://${new URL(env.SITE_ORIGIN).host}${path}`, {}, { LOCAL_ORIGINS: '' });

        expect(response.status).toBe(308);
        expect(response.headers.get('location')).toBe(`${env.SITE_ORIGIN}${path}`);
    });

    it('is answered in local development, which has no HTTPS, whatever hostname wrangler dev puts in the URL', async () => {
        const response = await call(`http://${new URL(env.SITE_ORIGIN).host}/api/health`);

        expect(response.status).toBe(200);
    });

    it('leaves HTTPS alone when deployed', async () => {
        const response = await call(`${env.SITE_ORIGIN}/api/health`, {}, { LOCAL_ORIGINS: '' });

        expect(response.status).toBe(200);
    });
});

describe('the root domain', () => {
    const ROOT = 'https://deanmoses.com';

    it('has a page that names its icon and sends a browser on to the site, open to crawlers', async () => {
        const response = await call(`${ROOT}/`, {}, { ASSETS });

        expect(response.status).toBe(200);
        const page = await response.text();
        expect(page).toContain('<link rel="icon" href="/apple-touch-icon.png"');
        expect(page).toContain(`<meta http-equiv="refresh" content="0; url=${env.SITE_ORIGIN}/"`);
        expect(response.headers.get('x-robots-tag')).toBeNull();
    });

    it.each(['/apple-touch-icon.png', '/favicon.ico'])('serves the icon at %s', async (path) => {
        const asked: string[] = [];
        const fetch: Fetcher['fetch'] = async (input) => {
            asked.push(new URL(input instanceof Request ? input.url : input).pathname);
            return new Response('icon', { headers: { 'content-type': 'image/png' } });
        };
        const response = await call(`${ROOT}${path}`, {}, { ASSETS: { ...ASSETS, fetch } });

        expect(response.headers.get('content-type')).toBe('image/png');
        expect(asked).toStrictEqual(['/apple-touch-icon.png']);
    });

    it.each(['/login', '/api/health', '/mcp', '/oauth/authorize', '/.well-known/oauth-authorization-server'])(
        'answers nothing of the site: %s',
        async (path) => {
            const response = await call(`${ROOT}${path}`, {}, { ASSETS });

            expect(response.status).toBe(404);
        },
    );
});

describe('the app and its files', () => {
    it('come from the assets binding, to anyone', async () => {
        const response = await call('/login', {}, { ASSETS });

        expect(response.status).toBe(200);
        await expect(response.text()).resolves.toBe('<!doctype html>');
    });

    it.each([
        { path: '/_app/immutable/bundle.abc.js', type: 'text/javascript', kept: true },
        // What index.html is answered for: a file of an earlier deploy, which is gone.
        { path: '/_app/immutable/bundle.old.js', type: 'text/html; charset=utf-8', kept: false },
        { path: '/', type: 'text/html', kept: false },
    ])('are kept by the browser for good only when named by their content: $path as $type', async (file) => {
        const fetch: Fetcher['fetch'] = async () => new Response('', { headers: { 'content-type': file.type } });
        const response = await call(file.path, {}, { ASSETS: { ...ASSETS, fetch } });

        expect(response.headers.get('cache-control')?.includes('immutable') ?? false).toBe(file.kept);
    });

    it('carry the headers every response does', async () => {
        const page = await call('/', {}, { ASSETS });
        const api = await call('/api/health');

        for (const response of [page, api]) {
            expect(response.headers.get('strict-transport-security')).toBe('max-age=31536000');
            expect(response.headers.get('x-frame-options')).toBe('DENY');
            expect(response.headers.get('x-robots-tag')).toContain('noindex');
        }
    });
});
