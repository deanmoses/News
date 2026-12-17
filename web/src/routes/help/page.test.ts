import { describe, expect, it } from 'vitest';
import { draw, missing, said, visit } from '#testing/pages.ts';
import { CLOSING } from '#lib/wording.ts';
import HelpPage from './+page.svelte';

describe('the help page', () => {
    /** The questions whose answers are showing. */
    function opened(): string[] {
        return [...document.querySelectorAll('details[open] > summary')].map((summary) => said(summary));
    }

    it('lists the questions, all folded', async () => {
        visit('/help');

        await draw(HelpPage);

        await expect
            .poll(
                missing(
                    `What do ${CLOSING.read.label} and ${CLOSING.skipped.label} do?`,
                    'How do I influence what stories I see?',
                    'Where did a story go?',
                    'What makes Mo News different?',
                    'Rank by interest not date',
                ),
            )
            .toStrictEqual([]);
        expect(opened()).toStrictEqual([]);
    });

    it('opens the one answer its address names', async () => {
        visit('/help#missing');

        await draw(HelpPage);

        await expect.poll(opened).toStrictEqual(['Where did a story go?']);
    });
});
