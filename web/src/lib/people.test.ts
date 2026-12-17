import { describe, expect, it } from 'vitest';
import { bothRead, readThis } from './people.ts';
import { DID } from './wording.ts';

describe(bothRead, () => {
    it.each([
        { usernames: ['ada'], says: `You and Ada both ${DID} this` },
        { usernames: ['ada', 'grace'], says: `You, Ada, and Grace all ${DID} this` },
    ])('says "$says"', ({ usernames, says }) => {
        expect(bothRead(usernames)).toBe(says);
    });
});

describe(readThis, () => {
    it.each([
        { usernames: ['ada'], says: `Ada ${DID} this` },
        { usernames: ['ada', 'grace'], says: `Ada and Grace ${DID} this` },
        { usernames: ['ada', 'grace', 'hedy'], says: `Ada, Grace, and Hedy ${DID} this` },
    ])('says "$says"', ({ usernames, says }) => {
        expect(readThis(usernames)).toBe(says);
    });
});
