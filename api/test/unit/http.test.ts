import { describe, expect, it, vi } from 'vitest';
import { askSite, mayPass } from '../../src/pipeline/http';

const ASKING = { agent: 'agent', timeoutMs: 1000, maxBytes: 10 };

/** Has every site answer this, and gives what it is asked. */
function answers(answer: () => Response) {
    const fetcher = vi.fn<typeof fetch>(async () => answer());
    vi.stubGlobal('fetch', fetcher);
    return fetcher;
}

describe(askSite, () => {
    it('says who asks, whatever other headers it is given', async () => {
        const fetcher = answers(() => new Response('here'));

        await askSite('https://example.com/', { ...ASKING, headers: { accept: 'text/html', 'User-Agent': 'Mozilla' } });

        const init = fetcher.mock.calls[0]?.[1];
        expect(Object.fromEntries(new Headers(init?.headers))).toStrictEqual({
            accept: 'text/html',
            'user-agent': 'agent',
        });
        expect(init?.signal).toBeInstanceOf(AbortSignal);
    });

    it('reads no more than it may, and says when there was more', async () => {
        answers(() => new Response('0123456789'));
        await expect(askSite('https://example.com/', ASKING)).resolves.toMatchObject({ complete: true });

        answers(() => new Response('0123456789a'));
        const answer = await askSite('https://example.com/', ASKING);
        expect(answer?.complete).toBe(false);
        expect(new TextDecoder().decode(answer?.bytes)).toBe('0123456789');
    });

    it('leaves unread what is not wanted', async () => {
        const audio = new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
        const cancelled = vi.spyOn(audio.body ?? new ReadableStream(), 'cancel');
        answers(() => audio);
        const isWanted = (headers: Headers): boolean => headers.get('Content-Type') === 'text/html';

        await expect(askSite('https://example.com/', { ...ASKING, isWanted })).resolves.toBeNull();
        expect(cancelled).toHaveBeenCalledExactlyOnceWith();
    });

    it.each([
        { status: 403, passes: false },
        { status: 404, passes: false },
        { status: 429, passes: true },
        { status: 503, passes: true },
    ])('throws for a $status, wanted or not, which may pass: $passes', async ({ status, passes }) => {
        answers(() => new Response('no', { status }));

        const [asked] = await Promise.allSettled([
            askSite('https://example.com/', { ...ASKING, isWanted: () => false }),
        ]);
        const error: unknown = asked.status === 'rejected' ? asked.reason : undefined;

        expect(error).toMatchObject({ message: `HTTP ${String(status)}` });
        expect(mayPass(error)).toBe(passes);
    });
});
