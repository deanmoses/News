import { describe, expect, it } from 'vitest';
import { type Place, hrefOf, placeOf } from './place.ts';

function at(href: string): Place {
    return placeOf(new URL(href, 'https://example.com'));
}

describe(placeOf, () => {
    it('is the articles, with no search, at the bare address', () => {
        expect(at('/')).toStrictEqual({ tab: 'read', query: null, trial: null });
    });

    it('reads the tab and the words searched for', () => {
        expect(at('/?tab=listen&q=slow+tea')).toStrictEqual({ tab: 'listen', query: 'slow tea', trial: null });
    });

    it('shows the search with an empty box when the address has no words yet', () => {
        expect(at('/?q=').query).toBe('');
    });

    it('reads the trial the reading view is shown under', () => {
        expect(at('/?trial=3&tab=watch')).toStrictEqual({ tab: 'watch', query: null, trial: 3 });
    });

    it.each(['0', '-1', 'three', '1.5', ''])('takes the trial %o for none', (named) => {
        expect(at(`/?trial=${named}`).trial).toBeNull();
    });

    it('takes a tab it does not know for the articles', () => {
        expect(at('/?tab=nonsense').tab).toBe('read');
    });
});

describe(hrefOf, () => {
    it('is the bare address for the articles', () => {
        expect(hrefOf({ tab: 'read', query: null, trial: null })).toBe('/');
    });

    it.each<Place>([
        { tab: 'watch', query: null, trial: null },
        { tab: 'read', query: '', trial: null },
        { tab: 'listen', query: 'slow tea & cake', trial: null },
        { tab: 'read', query: null, trial: 3 },
        { tab: 'watch', query: 'tea', trial: 12 },
    ])('names a place that reads back the same: %o', (place) => {
        expect(at(hrefOf(place))).toStrictEqual(place);
    });
});
