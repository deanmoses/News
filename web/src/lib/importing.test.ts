import { ADD_SOURCES_MAX, type FoundSource, type SharedSource, type Day } from '@news/shared';
import { describe, expect, it, vi } from 'vitest';
import { atOnce, offerOf, requestsFor } from './importing.ts';

const NOW = new Date('2001-06-15T12:00:00Z');

/** What the Worker finds at a feed's address. */
function found(
    feedUrl: string,
    { name = feedUrl, newest = '2001-06-01', stoppedId = null, ...source }: FoundChanges = {},
): FoundSource {
    return {
        source: {
            name,
            section: null,
            kind: 'read',
            description: null,
            site: null,
            icon: null,
            following: false,
            priority: 'normal',
            feedUrls: [feedUrl],
            followedBy: [],
            ...source,
        },
        latest: [],
        newest: newest as Day | null,
        add: { name, feedUrl, kind: 'read', cadence: 'weekly' },
        stoppedId,
    };
}

type FoundChanges = Partial<SharedSource> & { newest?: string | null; stoppedId?: number | null };

/** Has the Worker find these, and refuse any other address with what `refusals` has for it. Answers what it was asked. */
function finding(feeds: FoundSource[], refusals: Record<string, string> = {}): string[] {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (_path: string, { body }: { body: string }) => {
        const { url } = JSON.parse(body) as { url: string };
        asked.push(url);
        const feed = feeds.find(({ add }) => add.feedUrl === url);
        return feed === undefined
            ? Response.json({ errorMessage: refusals[url] ?? 'No' }, { status: 400 })
            : Response.json({ found: [feed] });
    });
    return asked;
}

async function offerFor(feeds: FoundSource[]): Promise<{ name: string; feeds: number; apart: string | null }[]> {
    finding(feeds);
    const { sources } = await offerOf(
        feeds.map(({ add }) => ({ name: add.name, feedUrl: add.feedUrl })),
        NOW,
    );
    return sources.map(({ source, feeds: its, apart }) => ({ name: source.name, feeds: its.length, apart }));
}

describe(offerOf, () => {
    it('offers what the user does not follow, and sets apart what they may not want', async () => {
        await expect(
            offerFor([
                found('https://a.example/', { name: 'Canal' }),
                found('https://b.example/', { name: 'Mine', following: true }),
                found('https://c.example/', { name: 'Old', newest: '1999-12-31' }),
                found('https://d.example/', { name: 'Empty', newest: null }),
                found('https://e.example/', { name: 'Stopped', stoppedId: 5 }),
                found('https://f.example/a1b2c3d4e5f6a7b8c9d0', { name: 'Secret' }),
                found('https://g.example/a1b2c3d4e5f6a7b8c9d0', { name: 'Shared', followedBy: ['ada'] }),
            ]),
        ).resolves.toStrictEqual([
            { name: 'Canal', feeds: 1, apart: null },
            { name: 'Old', feeds: 1, apart: 'nothing new since 1999' },
            { name: 'Empty', feeds: 1, apart: 'there is nothing in it' },
            { name: 'Stopped', feeds: 1, apart: 'you stopped following this' },
            { name: 'Secret', feeds: 1, apart: 'its address may be private to you' },
            { name: 'Shared', feeds: 1, apart: null },
        ]);
    });

    it('makes one source of the sections of a site, and two of the sites that share a name', async () => {
        await expect(
            offerFor([
                found('https://canal.example/tea', { name: 'Canal' }),
                found('https://canal.example/boats', { name: 'Canal' }),
                found('https://www.lock.example/feed', { name: 'Canal' }),
            ]),
        ).resolves.toStrictEqual([
            { name: 'Canal', feeds: 2, apart: null },
            { name: 'Canal (lock.example)', feeds: 1, apart: null },
        ]);
    });

    it('leaves out a section the user stopped when it offers the others', async () => {
        await expect(
            offerFor([
                found('https://canal.example/tea', { name: 'Canal', stoppedId: 5 }),
                found('https://canal.example/boats', { name: 'Canal' }),
            ]),
        ).resolves.toStrictEqual([{ name: 'Canal', feeds: 1, apart: null }]);
    });

    it('says why each of the rest cannot be followed, and sends a private address nowhere', async () => {
        const gone = 'https://gone.example/feed';
        const down = 'https://down.example/feed';
        const secret = 'https://paid.example/feed?token=hunter2';
        const asked = finding([], {
            [gone]: "That site didn't answer: HTTP 404",
            [down]: "That site didn't answer: HTTP 503",
            'not a url': "That isn't a URL.",
        });

        const { sources, refused } = await offerOf(
            [gone, down, secret, 'not a url'].map((feedUrl) => ({ name: 'It', feedUrl })),
            NOW,
        );

        expect(sources).toStrictEqual([]);
        expect(refused.map(({ why }) => why)).toStrictEqual([
            'nothing is at its address any more',
            "its site didn't answer",
            'its address is private to you',
            "that isn't a URL",
        ]);
        expect(asked).not.toContain(secret);
    });
});

describe(requestsFor, () => {
    it('adds the new feeds together, and turns on again what the user stopped', () => {
        const [one, two] = [found('https://a.example/'), found('https://b.example/')];

        expect(requestsFor([one, found('https://c.example/', { stoppedId: 5 }), two])).toStrictEqual([
            { method: 'POST', path: '/import', body: { sources: [one.add, two.add] } },
            { method: 'DELETE', path: '/5/inactive', body: {} },
        ]);
    });
});

describe(atOnce, () => {
    it('takes no more feeds than can be added at once', () => {
        const feed = found('https://a.example/');
        const offered = { source: feed.source, feeds: [feed, feed], apart: null };

        expect(atOnce(Array.from({ length: ADD_SOURCES_MAX }, () => offered))).toHaveLength(ADD_SOURCES_MAX / 2);
    });
});
