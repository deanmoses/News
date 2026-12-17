import type { FoundSource, SharedSource, Day } from '@news/shared';
import { describe, expect, it, vi } from 'vitest';
import { offerOf } from './importing.ts';

const NOW = new Date('2001-06-15T12:00:00Z');

/** What the Worker finds at a feed's address. */
function found(
    feedUrl: string,
    { name = feedUrl, newest = '2001-06-01', stopped = false, ...source }: FoundChanges = {},
): FoundSource {
    return {
        source: {
            id: null,
            name,
            section: null,
            kind: 'read',
            description: null,
            site: null,
            icon: null,
            following: false,
            priority: 'normal',
            feedUrl,
            followedBy: [],
            ...source,
        },
        latest: [],
        newest: newest as Day | null,
        add: { name, feedUrl, kind: 'read', cadence: 'weekly' },
        stopped,
    };
}

type FoundChanges = Partial<SharedSource> & { newest?: string | null; stopped?: boolean };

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

async function offerFor(feeds: FoundSource[]): Promise<{ name: string; apart: string | null }[]> {
    finding(feeds);
    const { sources } = await offerOf(
        feeds.map(({ add }) => ({ name: add.name, feedUrl: add.feedUrl })),
        NOW,
    );
    return sources.map(({ add, apart }) => ({ name: add.name, apart }));
}

describe(offerOf, () => {
    it('offers what the user does not follow, and sets apart what they may not want', async () => {
        await expect(
            offerFor([
                found('https://a.example/', { name: 'Canal' }),
                found('https://b.example/', { name: 'Mine', following: true }),
                found('https://c.example/', { name: 'Old', newest: '1999-12-31' }),
                found('https://d.example/', { name: 'Empty', newest: null }),
                found('https://e.example/', { name: 'Stopped', id: 5, stopped: true }),
                found('https://f.example/a1b2c3d4e5f6a7b8c9d0', { name: 'Secret' }),
                found('https://g.example/a1b2c3d4e5f6a7b8c9d0', { name: 'Shared', id: 6, followedBy: ['ada'] }),
            ]),
        ).resolves.toStrictEqual([
            { name: 'Canal', apart: null },
            { name: 'Old', apart: 'nothing new since 1999' },
            { name: 'Empty', apart: 'there is nothing in it' },
            { name: 'Stopped', apart: 'you stopped following this' },
            { name: 'Secret', apart: 'its address may be private to you' },
            { name: 'Shared', apart: null },
        ]);
    });

    it('tells apart the feeds that share a name, by their site or by where on it they are', async () => {
        await expect(
            offerFor([
                found('https://canal.example/tea', { name: 'Canal' }),
                found('https://canal.example/boats', { name: 'Canal' }),
                found('https://www.lock.example/feed', { name: 'canal' }),
                found('https://lock.example/audio', { name: 'Canal', kind: 'listen' }),
            ]),
        ).resolves.toStrictEqual([
            { name: 'Canal', apart: null },
            { name: 'Canal (canal.example/boats)', apart: null },
            { name: 'canal (lock.example)', apart: null },
            { name: 'Canal', apart: null },
        ]);
    });

    it('leaves the name of one that is here as it is', async () => {
        await expect(
            offerFor([
                found('https://canal.example/tea', { name: 'Canal' }),
                found('https://lock.example/feed', { name: 'Canal', id: 5, stopped: true }),
            ]),
        ).resolves.toStrictEqual([
            { name: 'Canal', apart: null },
            { name: 'Canal', apart: 'you stopped following this' },
        ]);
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
