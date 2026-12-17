import { API } from '@news/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { answering, button, draw, missing, visit } from '#testing/pages.ts';
import PeoplePage from './people/+page.svelte';
import { load as loadPeoplePage } from './people/+page.ts';

describe('the menu', () => {
    function menu(): Element | null {
        return document.querySelector('nav[aria-label="Pages"]');
    }

    beforeEach(async () => {
        visit('/people');
        answering({ [API.people]: { people: [] } });
        await draw(PeoplePage, loadPeoplePage);
    });

    it('links to each page by name, and marks the one showing', () => {
        const links = [...(menu()?.querySelectorAll('a') ?? [])];

        expect(links.map((link) => [link.textContent.trim(), link.getAttribute('href')])).toStrictEqual([
            ["What We're Reading", '/what-we-read'],
            ['People', '/people'],
            ['Sources', '/sources'],
            ['Preferences', '/prefs'],
            ['Assistant', '/assistant'],
            ['Status', '/status'],
            ['Help', '/help'],
        ]);
        expect(menu()?.querySelector('[aria-current="page"]')?.textContent.trim()).toBe('People');
        expect(document.querySelector('h1')?.textContent).toBe('People');
    });

    it('logs out, and goes to the login page', async () => {
        const assign = vi.spyOn(location, 'assign').mockReturnValue();
        answering({ [`POST ${API.logout}`]: {} });

        button('Log out')?.click();

        await expect.poll(() => assign.mock.calls).toStrictEqual([['/login']]);
    });

    it('says why, and offers it again, when logging out fails', async () => {
        const assign = vi.spyOn(location, 'assign').mockReturnValue();

        button('Log out')?.click();

        await expect.poll(missing(`Nothing at ${API.logout}`, 'Log out')).toStrictEqual([]);
        expect(assign).not.toHaveBeenCalled();
    });
});
