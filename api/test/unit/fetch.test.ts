import { describe, expect, it, vi } from 'vitest';
import { fetchFeed } from '../../src/pipeline/fetch';
import { userAgent } from '../../src/pipeline/http';

describe(fetchFeed, () => {
    it('says what it is and decodes the encoding the feed declares', async () => {
        const body = Uint8Array.from([
            ...new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-1"?><t>caf'),
            0xe9,
        ]);
        const fetcher = vi.fn<typeof fetch>(async () => new Response(body));
        vi.stubGlobal('fetch', fetcher);

        const fetched = await fetchFeed('https://example.com/feed', userAgent('https://reader.example'));

        expect(fetched).toMatchObject({ changed: true, xml: expect.stringMatching(/café$/v) });
        expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('User-Agent')).toBe(
            'NewsReader/1.0 (a personal feed reader; +https://reader.example)',
        );
    });

    it('throws when the site refuses', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn<typeof fetch>(async () => new Response('Forbidden', { status: 403 })),
        );

        await expect(fetchFeed('https://example.com/feed', 'agent')).rejects.toThrow('HTTP 403');
    });

    it('asks only for a copy newer than the one it names, and says when there is none', async () => {
        const known = { etag: '"one"', lastModified: 'Fri, 15 Jun 2001 10:00:00 GMT' };
        const fetcher = vi.fn<typeof fetch>(async (input, init) => {
            const asked = new Request(input, init).headers;
            return asked.get('If-None-Match') === '"one"' && asked.get('If-Modified-Since') === known.lastModified
                ? new Response(null, { status: 304 })
                : new Response('<rss/>', { headers: { etag: '"one"', 'Last-Modified': known.lastModified } });
        });
        vi.stubGlobal('fetch', fetcher);

        await expect(fetchFeed('https://example.com/feed', 'agent')).resolves.toStrictEqual({
            changed: true,
            xml: '<rss/>',
            url: 'https://example.com/feed',
            validators: known,
        });
        await expect(fetchFeed('https://example.com/feed', 'agent', known)).resolves.toStrictEqual({ changed: false });
        await expect(
            fetchFeed('https://example.com/feed', 'agent', { etag: null, lastModified: null }),
        ).resolves.toMatchObject({ xml: '<rss/>' });
    });

    it('stops reading a feed that is too large', async () => {
        const megabyte = new Uint8Array(1_000_000);
        let sent = 0;
        const endless = new ReadableStream<Uint8Array>({
            pull(controller) {
                sent++;
                controller.enqueue(megabyte);
            },
        });
        vi.stubGlobal(
            'fetch',
            vi.fn<typeof fetch>(async () => new Response(endless)),
        );

        await expect(fetchFeed('https://example.com/feed', 'agent')).rejects.toThrow('Larger than 10 MB');
        expect(sent).toBeLessThan(15);
    });
});
