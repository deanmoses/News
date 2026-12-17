import { API } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { answering, draw, missing, visit } from '#testing/pages.ts';
import LoginPage from './+page.svelte';

describe('the login page', () => {
    it('offers to log in', async () => {
        visit('/login');
        answering({ [API.authStatus]: { username: null } });

        await draw(LoginPage);

        await expect.poll(missing('care about', 'Log in with passkey', 'By invitation only')).toStrictEqual([]);
    });

    it('offers to log out to one who is logged in', async () => {
        visit('/login');
        answering({ [API.authStatus]: { username: 'ada' } });

        await draw(LoginPage);

        await expect.poll(missing("You're logged in.", 'Log out')).toStrictEqual([]);
    });
});
