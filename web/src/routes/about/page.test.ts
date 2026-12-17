import { describe, expect, it } from 'vitest';
import { draw, missing, visit } from '#testing/pages.ts';
import AboutPage from './+page.svelte';

describe('the about page', () => {
    it('says what the site is and what it goes by', async () => {
        visit('/about');

        await draw(AboutPage);

        await expect
            .poll(
                missing(
                    'This is a slow newsreader.',
                    'Rank by interest not date',
                    'Oldies but goodies',
                    'By invitation only',
                ),
            )
            .toStrictEqual([]);
    });
});
