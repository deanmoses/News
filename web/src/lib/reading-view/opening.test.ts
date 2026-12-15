import { describe, expect, it } from 'vitest';
import { opening } from './opening.ts';

const EPISODE = 'https://podcasts.apple.com/us/podcast/a-show/id1000000001?i=1000000002';

describe(opening, () => {
    it('hands an Apple Podcasts episode to the Podcasts app on a Mac, in place', () => {
        expect(opening(EPISODE, true)).toStrictEqual({
            href: 'podcasts://podcasts.apple.com/us/podcast/a-show/id1000000001?i=1000000002',
            target: undefined,
        });
    });

    it('opens it as it is on an iPad or iPhone, which hands it to the app itself', () => {
        expect(opening(EPISODE, false)).toStrictEqual({ href: EPISODE, target: '_blank' });
    });

    it('opens anything else in a tab of its own', () => {
        expect(opening('https://paper.example/bridges', true)).toStrictEqual({
            href: 'https://paper.example/bridges',
            target: '_blank',
        });
    });
});
