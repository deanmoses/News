import { API, type PEOPLE } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it } from 'vitest';
import { answering, draw, missing, sent } from '#testing/pages.ts';
import PeoplePage from './+page.svelte';
import { load as loadPeoplePage } from './+page.ts';

describe('the people page', () => {
    const GRACE = { username: 'grace', following: false, followsYou: true };

    it('lists everyone, says who follows the user, and follows one', async () => {
        const people: InferInput<typeof PEOPLE> = {
            people: [GRACE, { username: 'hedy', following: true, followsYou: false }],
        };
        answering({ [API.people]: people, [`PUT ${API.people}/grace/following`]: { ...GRACE, following: true } });

        await draw(PeoplePage, loadPeoplePage);

        await expect.poll(missing('Grace Follows you Follow', 'Hedy Unfollow')).toStrictEqual([]);

        document.querySelector<HTMLButtonElement>('main > ul button')?.click();

        await expect.poll(missing('Grace Follows you Unfollow')).toStrictEqual([]);
        expect(sent()).toStrictEqual([[`PUT ${API.people}/grace/following`]]);
    });

    it('says why one could not be followed', async () => {
        answering({ [API.people]: { people: [GRACE] } });

        await draw(PeoplePage, loadPeoplePage);
        document.querySelector<HTMLButtonElement>('main > ul button')?.click();

        await expect
            .poll(missing('Nothing at /api/people/grace/following', 'Grace Follows you Follow'))
            .toStrictEqual([]);
    });

    it('says so when nobody else is here', async () => {
        answering({ [API.people]: { people: [] } });

        await draw(PeoplePage, loadPeoplePage);

        await expect.poll(missing('Nobody else is here yet.')).toStrictEqual([]);
    });
});
