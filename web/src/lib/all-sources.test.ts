import type { SharedSource } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { followersOf, matching } from './all-sources.ts';

function source(changes: Partial<SharedSource>): SharedSource {
    return {
        name: 'Canal Weekly',
        kind: 'read',
        description: null,
        site: null,
        following: false,
        followedBy: ['ada'],
        ...changes,
    };
}

describe(matching, () => {
    const SOURCES = [
        source({ name: 'Lock Talk', kind: 'listen', followedBy: ['grace'] }),
        source({ name: 'Canal Weekly', followedBy: ['ada', 'grace'] }),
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
        expect(matching(SOURCES, query).flatMap(({ sources }) => sources.map(({ name }) => name))).toStrictEqual(finds);
    });
});

describe(followersOf, () => {
    it.each([
        { following: false, followedBy: ['ada'], says: 'Ada' },
        { following: true, followedBy: ['ada', 'grace'], says: 'You, Ada, Grace' },
        { following: false, followedBy: ['ada', 'grace', 'hedy', 'joan', 'mary'], says: 'Ada, Grace, Hedy +2' },
        { following: true, followedBy: [], says: 'You' },
        { following: false, followedBy: [], says: '' },
    ])('says "$says"', ({ says, ...who }) => {
        expect(followersOf(source(who))).toBe(says);
    });
});
