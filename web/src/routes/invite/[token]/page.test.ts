import { API } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { answering, draw, missing, visit } from '#testing/pages.ts';
import InvitePage from './+page.svelte';

describe('the invite page', () => {
    it('offers to create a passkey for the one invited', async () => {
        visit('/invite/abc', { token: 'abc' });
        answering({ [`POST ${API.checkInvite}`]: { username: 'ada' } });

        await draw(InvitePage);

        await expect.poll(missing('log in as ada', 'Create passkey')).toStrictEqual([]);
    });

    it('says why an invite is no good', async () => {
        visit('/invite/abc', { token: 'abc' });
        answering({});

        await draw(InvitePage);

        await expect
            .poll(missing(`Nothing at ${API.checkInvite}`, 'already created a passkey, log in'))
            .toStrictEqual([]);
    });
});
