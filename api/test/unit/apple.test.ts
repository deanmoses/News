import { describe, expect, it } from 'vitest';
import { type AppleEpisode, appleLink, episodesOf, matching } from '../../src/pipeline/apple';

const SHOW = 'https://podcasts.apple.com/us/podcast/a-show/id1000000001';

describe(appleLink, () => {
    it("keeps an episode's address without what Apple adds to count clicks", () => {
        expect(appleLink(`${SHOW}?i=1000000002&uo=4`)).toBe(`${SHOW}?i=1000000002`);
    });

    it('refuses an address that is not in Apple Podcasts', () => {
        expect(appleLink('https://podcasts.apple.com.example/x?i=1')).toBeNull();
        expect(appleLink('not an address')).toBeNull();
    });
});

describe(episodesOf, () => {
    it('answers the episodes Apple lists, without the show itself', () => {
        const answer = {
            resultCount: 3,
            results: [
                { kind: 'podcast', trackName: 'A show', trackViewUrl: `${SHOW}?uo=4` },
                {
                    kind: 'podcast-episode',
                    trackName: 'Canals',
                    trackViewUrl: `${SHOW}?i=1000000002&uo=4`,
                    episodeUrl: 'https://cdn.example/canals.mp3',
                },
                { kind: 'podcast-episode', trackName: 'Bridges', trackViewUrl: `${SHOW}?i=1000000003` },
                { kind: 'podcast-episode', trackName: 'Elsewhere', trackViewUrl: 'https://elsewhere.example/1' },
            ],
        };

        expect(episodesOf(answer)).toStrictEqual([
            { title: 'Canals', audio: 'https://cdn.example/canals.mp3', link: `${SHOW}?i=1000000002` },
            { title: 'Bridges', audio: null, link: `${SHOW}?i=1000000003` },
        ]);
    });

    it('answers nothing for what is not a lookup', () => {
        expect(episodesOf({ errorMessage: 'Invalid value(s) for key(s): [id]' })).toStrictEqual([]);
        expect(episodesOf(null)).toStrictEqual([]);
    });
});

describe(matching, () => {
    const EPISODES: AppleEpisode[] = [
        { title: 'Canals: how they rise', audio: 'https://cdn.example/1.mp3', link: `${SHOW}?i=1` },
        { title: 'Bridges', audio: 'https://cdn.example/2.mp3', link: `${SHOW}?i=2` },
    ];

    it('finds an episode by its title, whatever its punctuation, spacing and case', () => {
        expect(matching({ title: 'Canals — How They Rise', link: 'https://show.example/canals' }, EPISODES)).toBe(
            EPISODES[0],
        );
    });

    it('finds an episode by its audio file when the titles differ', () => {
        expect(matching({ title: 'Episode 2: Bridges', link: 'https://cdn.example/2.mp3' }, EPISODES)).toBe(
            EPISODES[1],
        );
    });

    it("finds the one episode whose title holds the item's, or is held in it, when neither is short", () => {
        const numbered = { title: "189: Hitler's Yacht", audio: null, link: `${SHOW}?i=3` };
        const tagged = { title: 'Affirm: The Internet’s American Express', audio: null, link: `${SHOW}?i=4` };
        const episodes = [...EPISODES, numbered, tagged];

        expect(matching({ title: 'Hitler’s Yacht', link: 'https://show.example/189' }, episodes)).toBe(numbered);
        expect(
            matching(
                { title: 'Affirm: The Internet’s American Express - [Business Breakdowns, EP.249]', link: 'x' },
                episodes,
            ),
        ).toBe(tagged);
    });

    it('finds nothing by a title that is short or inside more than one', () => {
        const parts = [
            { title: 'How canals rise, part 1', audio: null, link: `${SHOW}?i=5` },
            { title: 'How canals rise, part 2', audio: null, link: `${SHOW}?i=6` },
        ];

        expect(matching({ title: 'Canals', link: 'https://show.example/canals' }, EPISODES)).toBeUndefined();
        expect(matching({ title: 'How canals rise', link: 'https://show.example/rise' }, parts)).toBeUndefined();
    });

    it('finds nothing for an episode Apple does not list, or a title with no letters', () => {
        expect(matching({ title: 'Tunnels', link: 'https://show.example/tunnels' }, EPISODES)).toBeUndefined();
        const untitled = { title: '?', audio: null, link: `${SHOW}?i=3` };
        expect(matching({ title: '—', link: 'https://show.example/dash' }, [untitled])).toBeUndefined();
    });
});
