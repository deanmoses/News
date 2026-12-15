import { describe, expect, it } from 'vitest';
import {
    type ScoringPreferences,
    preferencesDocument,
    scoringPrompt,
    scoringPromptAlone,
} from '../../src/pipeline/prompt';

const PREFERENCES: ScoringPreferences = {
    sourceStances: [
        { source: 'The Gazette', stance: 'favourite', note: 'Read for years.' },
        { source: 'A Comic', stance: 'exempt' },
    ],
    interests: [
        { name: 'Bridges', description: 'How they are built.', strength: 'priority' },
        { name: 'Lighthouses', description: 'Their keepers', strength: 'boost', endsOn: '2001-06-15' },
        { name: 'Canals', description: 'Old and new.', strength: 'priority' },
        { name: 'A game', description: 'Analysis only.', strength: 'boost', itemCap: 1 },
    ],
    exclusions: [{ name: 'Sport', description: 'Scores and transfers.' }],
    styleRules: ['Prefer reporting to opinion.'],
    examples: [
        { title: 'The long bridge', verdict: 'liked', note: 'Patient and exact.' },
        { title: 'Ten bridges ranked', verdict: 'disliked' },
    ],
};

describe(preferencesDocument, () => {
    it('numbers the priorities in order and lists the boosts apart from them', () => {
        const document = preferencesDocument(PREFERENCES, '2001-06-01');

        expect(document).toContain('1. **Bridges.** How they are built.\n2. **Canals.** Old and new.');
        expect(document).toContain('- **Lighthouses.** Their keepers. Until 2001-06-15.');
        expect(document).toContain('- **A game.** Analysis only. Ongoing. He wants at most 1 of these at a time');
    });

    it('keeps an interest through its last day and drops it the day after', () => {
        expect(preferencesDocument(PREFERENCES, '2001-06-15')).toContain('Lighthouses');
        expect(preferencesDocument(PREFERENCES, '2001-06-16')).not.toContain('Lighthouses');
    });

    it('writes out the sources, rules, examples and exclusions', () => {
        const document = preferencesDocument(PREFERENCES, '2001-06-01');

        expect(document).toContain('- **The Gazette** (favourite): Read for years.');
        expect(document).toContain('- **A Comic** (exempt)');
        expect(document).toContain('- Prefer reporting to opinion.');
        expect(document).toContain('- "The long bridge": Patient and exact.');
        expect(document).toContain('## Pieces he did not like\n\n- "Ten bridges ranked"');
        expect(document).toContain('- **Sport.** Scores and transfers.');
    });

    it('leaves out a section with nothing in it', () => {
        const document = preferencesDocument({ ...PREFERENCES, exclusions: [], examples: [] }, '2001-06-01');

        expect(document).not.toContain('## Leave out');
        expect(document).not.toContain('## Pieces');
    });

    it('puts what is left out last, where later rules win', () => {
        expect(preferencesDocument(PREFERENCES, '2001-06-01').split('## ').at(-1)).toMatch(/^Leave out/v);
    });
});

describe(scoringPrompt, () => {
    it('gives the day and wraps the preferences', () => {
        const prompt = scoringPrompt(PREFERENCES, '2001-06-01');

        expect(prompt).toContain("Today's date is 2001-06-01.");
        expect(prompt).toMatch(/<preferences>\n## What matters most[\s\S]*\n<\/preferences>$/v);
    });
});

describe(scoringPromptAlone, () => {
    it('gives the day and wraps the preferences', () => {
        const prompt = scoringPromptAlone(PREFERENCES, '2001-06-01');

        expect(prompt).toContain("Today's date is 2001-06-01.");
        expect(prompt).toMatch(/<preferences>\n## What matters most[\s\S]*\n<\/preferences>$/v);
    });

    it('asks nothing that takes seeing several items at once', () => {
        const prompt = scoringPromptAlone(PREFERENCES, '2001-06-01');

        expect(prompt).not.toMatch(/batch|duplicate|whole range|only the best of them/iv);
        expect(prompt).toContain('- **A game.** Analysis only. Ongoing. He wants at most 1 of these at a time');
    });

    it('leaves a piece out for what it is, not for a word in it, and asks for no good news', () => {
        const prompt = scoringPromptAlone(PREFERENCES, '2001-06-01');

        expect(prompt).toContain('judged by what the piece is, not by a word in it');
        expect(prompt).toContain('the lack of a hopeful angle is never a reason to mark one down');
    });

    it('ties the examples to the scale', () => {
        const prompt = scoringPromptAlone(PREFERENCES, '2001-06-01');

        expect(prompt).toContain('would score 85 or more.\n\n- "The long bridge": Patient and exact.');
        expect(prompt).toContain('Each would score below 50.\n\n- "Ten bridges ranked"');
    });

    it('is no shorter than the prompt for batches, which is long enough for the API to store', () => {
        expect(scoringPromptAlone(PREFERENCES, '2001-06-01').length).toBeGreaterThanOrEqual(
            scoringPrompt(PREFERENCES, '2001-06-01').length,
        );
    });
});

describe('the text about the reader', () => {
    const ABOUT = 'Reads slowly and dislikes alarm.';

    it.each([
        { name: 'one item', prompt: scoringPromptAlone },
        { name: 'a batch', prompt: scoringPrompt },
    ])('comes before the rules for $name, which then say nothing of one reader in particular', ({ prompt }) => {
        const written = prompt({ ...PREFERENCES, about: ABOUT }, '2001-06-01');

        expect(written).toContain(`<about-the-reader>\n${ABOUT}\n</about-the-reader>\n\nYou will be given`);
        expect(written).not.toMatch(/\b(?:he|him|his)\b|peace of mind|good news/iv);
        expect(written).toContain('## Pieces they did not like');
        expect(written).toContain('They want at most 1 of these at a time');
    });

    it('is not mentioned when there is none', () => {
        expect(scoringPromptAlone(PREFERENCES, '2001-06-01')).not.toContain('about-the-reader');
    });
});
