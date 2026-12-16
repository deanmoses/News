import { describe, expect, it } from 'vitest';
import { readThis } from './people.ts';

describe(readThis, () => {
    it.each([
        { usernames: ['ada'], says: 'Ada read this' },
        { usernames: ['ada', 'grace'], says: 'Ada and Grace read this' },
        { usernames: ['ada', 'grace', 'hedy'], says: 'Ada, Grace, and Hedy read this' },
    ])('says "$says"', ({ usernames, says }) => {
        expect(readThis(usernames)).toBe(says);
    });
});
