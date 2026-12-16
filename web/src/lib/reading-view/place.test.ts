import { describe, expect, it } from 'vitest';
import { searchHref, tabHref, tabShown, trialOf } from './place.ts';

function at(href: string): URL {
    return new URL(href, 'https://example.com');
}

describe(trialOf, () => {
    it('reads the trial the reading view is shown under', () => {
        expect(trialOf(at('/videos?trial=3'))).toBe(3);
        expect(trialOf(at('/videos'))).toBeNull();
    });

    it.each(['0', '-1', 'three', '1.5', ''])('takes the trial %o for none', (named) => {
        expect(trialOf(at(`/?trial=${named}`))).toBeNull();
    });
});

describe(tabHref, () => {
    it('is a short address for each tab, which keeps the trial', () => {
        expect((['read', 'watch', 'listen'] as const).map((tab) => tabHref(tab))).toStrictEqual([
            '/',
            '/videos',
            '/podcasts',
        ]);
        expect(tabHref('listen', 3)).toBe('/podcasts?trial=3');
    });
});

describe(searchHref, () => {
    it('holds what is searched for, whatever is in it, and keeps the trial', () => {
        expect(searchHref('')).toBe('/search');
        expect(at(searchHref('slow tea & cake', 3)).searchParams.get('q')).toBe('slow tea & cake');
        expect(trialOf(at(searchHref('tea', 3)))).toBe(3);
    });
});

describe(tabShown, () => {
    it('is the tab the address names, or the first there is when that one is empty', () => {
        expect(tabShown(['read', 'listen'], 'listen')).toBe('listen');
        expect(tabShown(['read', 'listen'], 'watch')).toBe('read');
        expect(tabShown(['watch', 'listen'])).toBe('watch');
    });
});
