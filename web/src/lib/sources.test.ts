import type { Source } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { followed } from './sources.ts';

function source(changes: Partial<Source>): Source {
    return {
        id: 1,
        name: 'Canal Weekly',
        feedUrl: 'https://canal.example/feed',
        kind: 'read',
        cadence: 'weekly',
        active: true,
        inactiveReason: null,
        priority: 'normal',
        applePodcastsId: null,
        description: null,
        ...changes,
    };
}

/** The sections of one source whose feeds have these addresses. */
function sections(...addresses: string[]): string[] | undefined {
    return followed(addresses.map((feedUrl) => source({ feedUrl })))[0]?.groups[0]?.sources[0]?.sections;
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
            ['Podcasts', [['Others', 'Lock Talk']]],
        ]);
    });

    it('leaves out what the user does not follow', () => {
        expect(followed([source({ active: false, inactiveReason: 'Too fast' })])).toStrictEqual([]);
    });

    it('lists names alphabetically, whatever their capitals, with "The" passed over', () => {
        const [articles] = followed(['Dam', 'The Canal', 'bridge'].map((name) => source({ name })));

        expect(articles?.groups[0]?.sources.map(({ name }) => name)).toStrictEqual(['bridge', 'The Canal', 'Dam']);
    });

    it('lists feeds that share a name once, with the section each is of', () => {
        expect(
            sections(
                'https://paper.example/the-lakes/rss.xml',
                'https://paper.example/tea-and-cake/rss.xml',
                'https://paper.example/boats/rss.xml',
            ),
        ).toStrictEqual(['Boats', 'The Lakes', 'Tea and Cake']);
    });

    it('names no section for a source with one feed', () => {
        expect(sections('https://paper.example/boats/rss.xml')).toStrictEqual([]);
    });

    it('gives feeds whose paths are the same by their addresses', () => {
        expect(sections('https://paper.example/feed?id=2', 'https://paper.example/feed?id=1')).toStrictEqual([
            'paper.example/feed?id=1',
            'paper.example/feed?id=2',
        ]);
    });
});
