import { describe, expect, it } from 'vitest';
import { type ScoringPreferences, preferencesFor, scoringPrompt } from '../../src/pipeline/prompt';

const PREFERENCES: ScoringPreferences = {
    about: 'Reads slowly and dislikes alarm.',
    sourceStances: [
        { source: 'The Gazette', stance: 'favourite', note: 'Read for years.' },
        { source: 'The Letter', stance: 'favourite' },
        { source: 'A Comic', stance: 'exempt' },
    ],
    interests: [
        { name: 'Bridges', description: 'How they are built.', strength: 'priority' },
        { name: 'Lighthouses', description: 'Their keepers.', strength: 'boost', endsOn: '2001-06-15' },
    ],
    exclusions: [
        { name: 'Sport', description: 'Scores and transfers.' },
        { name: 'Weather', description: 'Forecasts.' },
    ],
    styleRules: ['Prefer reporting to opinion.'],
    examples: [{ title: 'The long bridge', verdict: 'liked' }],
};

describe(scoringPrompt, () => {
    it('slots in who the reader is, what they like and dislike in order, and their sources', () => {
        const prompt = scoringPrompt(PREFERENCES, '2001-06-01');

        expect(prompt).toContain('<reader>\nReads slowly and dislikes alarm.\n</reader>');
        expect(prompt).toContain(
            '<likes>\nMost liked first.\n\n- **Bridges**: How they are built.\n- **Lighthouses**: Their keepers.\n</likes>',
        );
        expect(prompt).toContain(
            '<dislikes>\n- **Sport**: Scores and transfers.\n- **Weather**: Forecasts.\n</dislikes>',
        );
        expect(prompt).toContain('<favourite_sources>\nThe Gazette, The Letter\n</favourite_sources>');
        expect(prompt).toContain('scores 50 or more.\n\nA Comic\n</always_shown_sources>');
        expect(prompt).toContain("Today's date is 2001-06-01.");
    });

    it('says nothing of any reader in its own words', () => {
        const nobody = { sourceStances: [], interests: [], exclusions: [], styleRules: [], examples: [] };

        const prompt = scoringPrompt(nobody, '2001-06-01');

        expect(prompt).not.toMatch(/\b(?:he|him|his|she|her)\b/iv);
        expect(prompt).not.toMatch(/^<\/?[a-z_]+>$/mv);
    });

    it('asks for a line about the piece alone, since it is shown under the source and headline', () => {
        const prompt = scoringPrompt(PREFERENCES, '2001-06-01');

        expect(prompt).toContain('never name the source');
        expect(prompt).toContain('never mention the reader');
    });

    it('keeps a like through its last day and drops it the day after', () => {
        expect(scoringPrompt(PREFERENCES, '2001-06-15')).toContain('Lighthouses');
        expect(scoringPrompt(PREFERENCES, '2001-06-16')).not.toContain('Lighthouses');
    });

    it('has only the likes and dislikes that are for the kind of item', () => {
        const some = {
            ...PREFERENCES,
            interests: [
                { name: 'Bridges', description: 'Built.', strength: 'boost' as const, kinds: ['read' as const] },
            ],
            exclusions: [
                ...PREFERENCES.exclusions,
                { name: 'Recipes', description: 'Any.', kinds: ['read', 'watch'] as const },
            ],
        };

        const names = (kind: 'read' | 'watch' | 'listen'): string[] => {
            const { interests, exclusions } = preferencesFor(some, kind);
            return [...interests, ...exclusions].map(({ name }) => name);
        };

        expect(names('read')).toStrictEqual(['Bridges', 'Sport', 'Weather', 'Recipes']);
        expect(names('watch')).toStrictEqual(['Sport', 'Weather', 'Recipes']);
        expect(names('listen')).toStrictEqual(['Sport', 'Weather']);
    });

    it('asks for the score after what the piece is', () => {
        const prompt = scoringPrompt(PREFERENCES, '2001-06-01');
        const asked = [...prompt.matchAll(/^- (?<name>[a-z]+): /gmv)].map((match) => match.groups?.['name']);

        expect(asked).toStrictEqual(['form', 'exclusions', 'interests', 'topic', 'reason', 'score']);
    });
});
