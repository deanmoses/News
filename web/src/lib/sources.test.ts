import { API, type SharedSource } from '@news/shared';
import { describe, expect, it, vi } from 'vitest';
import { followed, followersOf, loadSources, matching, notFollowed, sectionsOf } from './sources.ts';

function source(changes: Partial<SharedSource>): SharedSource {
    return {
        name: 'Canal Weekly',
        kind: 'read',
        description: null,
        site: null,
        icon: null,
        following: true,
        priority: 'normal',
        feedUrls: ['https://canal.example/feed'],
        followedBy: ['ada'],
        ...changes,
    };
}

describe(followed, () => {
    it('groups by kind in the order of the tabs, then always shown, favorites and others, with none empty', () => {
        const groups = followed([
            source({ name: 'Lock Talk', kind: 'listen' }),
            source({ name: 'Plain' }),
            source({ name: 'Liked', priority: 'favorite' }),
            source({ name: 'Sure', priority: 'always shown' }),
        ]);

        expect(
            groups.map(({ label, groups: its }) => [label, its.map((group) => [group.label, group.sources[0]?.name])]),
        ).toStrictEqual([
            [
                'Articles',
                [
                    ['Always shown', 'Sure'],
                    ['Favorites', 'Liked'],
                    ['Others', 'Plain'],
                ],
            ],
            ['Podcasts', [[null, 'Lock Talk']]],
        ]);
    });

    it('leaves out what the user does not follow, which is all that the other list has', () => {
        const sources = [source({ following: false }), source({ name: 'Plain' })];

        const names = [followed(sources), notFollowed(sources)].map((kinds) =>
            kinds.flatMap(({ groups }) => groups.flatMap((group) => group.sources.map(({ name }) => name))),
        );

        expect(names).toStrictEqual([['Plain'], ['Canal Weekly']]);
    });

    it('lists names alphabetically, whatever their capitals, with "The" passed over', () => {
        const [articles] = followed(['Dam', 'The Canal', 'bridge'].map((name) => source({ name })));

        expect(articles?.groups[0]?.sources.map(({ name }) => name)).toStrictEqual(['bridge', 'The Canal', 'Dam']);
    });
});

describe(matching, () => {
    const SOURCES = [
        source({ name: 'Lock Talk', kind: 'listen', followedBy: ['grace'] }),
        source({ name: 'Canal Weekly', followedBy: ['ada', 'grace'], following: false }),
        source({ name: 'Bridge Review', description: 'Essays on ironwork' }),
    ];

    it.each([
        { query: '', finds: ['Canal Weekly', 'Bridge Review', 'Lock Talk'] },
        { query: ' WEEK canal ', finds: ['Canal Weekly'] },
        { query: 'grace', finds: ['Canal Weekly', 'Lock Talk'] },
        { query: 'podcast grace', finds: ['Lock Talk'] },
        { query: 'ironwork', finds: ['Bridge Review'] },
        { query: 'tram', finds: [] },
    ])('finds $finds for "$query", by kind and in the order given', ({ query, finds }) => {
        expect(
            matching(SOURCES, query).flatMap(({ groups }) =>
                groups.flatMap(({ sources }) => sources.map(({ name }) => name)),
            ),
        ).toStrictEqual(finds);
    });
});

describe(followersOf, () => {
    it.each([
        { following: false, followedBy: ['ada'], says: 'Ada' },
        { following: true, followedBy: ['ada', 'grace'], says: 'You, Ada, Grace' },
        { following: false, followedBy: ['ada', 'grace', 'hedy', 'joan', 'mary'], says: 'Ada, Grace, Hedy +2' },
        { following: true, followedBy: [], says: '' },
    ])('says "$says"', ({ says, ...who }) => {
        expect(followersOf(source(who))).toBe(says);
    });
});

describe(sectionsOf, () => {
    it('names the section each of several feeds is of', () => {
        expect(
            sectionsOf([
                'https://paper.example/the-lakes/rss.xml',
                'https://paper.example/tea-and-cake/rss.xml',
                'https://paper.example/boats/rss.xml',
            ]),
        ).toStrictEqual(['Boats', 'The Lakes', 'Tea and Cake']);
    });

    it('names no section for a source with one feed', () => {
        expect(sectionsOf(['https://paper.example/boats/rss.xml'])).toStrictEqual([]);
    });

    it('gives feeds whose paths are the same by their addresses', () => {
        expect(sectionsOf(['https://paper.example/feed?id=2', 'https://paper.example/feed?id=1'])).toStrictEqual([
            'paper.example/feed?id=1',
            'paper.example/feed?id=2',
        ]);
    });
});

describe(loadSources, () => {
    const [mine, rest] = [source({}), source({ name: 'Plain', following: false })];

    function answering(sources: SharedSource[]): void {
        vi.stubGlobal('fetch', async (address: string) => {
            expect(address).toBe(API.sources);
            return Response.json({ sources });
        });
    }

    it.each([
        { following: true, sources: [rest], goes: '/sources/not-following' },
        { following: false, sources: [mine], goes: '/sources' },
        { following: false, sources: [], goes: '/sources' },
    ])('goes to $goes from a list with nothing in it', async ({ following, sources, goes }) => {
        answering(sources);

        await expect(loadSources(following)).rejects.toMatchObject({ location: goes });
    });

    it.each([
        { following: true, sources: [mine, rest] },
        { following: false, sources: [mine, rest] },
        { following: true, sources: [] },
    ])('stays otherwise', async ({ following, sources }) => {
        answering(sources);

        await expect(loadSources(following)).resolves.toStrictEqual({ sources });
    });
});
