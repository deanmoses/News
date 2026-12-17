import { API, type ALL_SOURCES, type FOUND_SOURCES, type Source } from '@news/shared';
import type { InferInput } from 'valibot';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { newcomer } from '#lib/newcomer.svelte.ts';
import { answering, button, draw, missing, said, sent } from '#testing/pages.ts';
import AddPage from './add/+page.svelte';
import { load as loadAddPage } from './add/+page.ts';
import ImportPage from './import/+page.svelte';
import { load as loadImportPage } from './import/+page.ts';
import SourcesPage from './+page.svelte';
import { load as loadSourcesPage } from './+page.ts';

describe('the sources page', () => {
    const PAPER = {
        id: 1,
        name: 'Canal Weekly',
        section: null,
        kind: 'read',
        description: 'Slow boats and those who live on them',
        site: 'https://canal.example',
        icon: '/api/icon/canal.example',
        following: false,
        priority: 'normal',
        feedUrl: 'https://canal.example/feed',
        followedBy: ['grace'],
    };
    const SHOW = {
        id: 2,
        name: 'Lock Talk',
        section: 'Tea',
        kind: 'listen',
        description: null,
        site: null,
        icon: null,
        following: true,
        priority: 'favorite',
        feedUrl: 'https://lock.example/tea/rss.xml',
        followedBy: ['hedy'],
    };
    const SOURCES = { sources: [PAPER, SHOW] } as InferInput<typeof ALL_SOURCES>;
    const FOLLOWING = `${API.settingsSources}/1/following`;
    const PRIORITY = `${API.settingsSources}/2/priority`;

    /** A source as an operation on it answers it. */
    function answered({ id, name, section, feedUrl }: typeof PAPER | typeof SHOW, own: Partial<Source>): object {
        const shared = { kind: 'read', cadence: 'weekly', applePodcastsId: null, description: null };
        return {
            id,
            name,
            section,
            feedUrl,
            ...shared,
            active: true,
            inactiveReason: null,
            priority: 'normal',
            ...own,
        };
    }

    beforeEach(() => {
        // Choosing from a menu closes it, and happy-dom has no popovers.
        Object.assign(HTMLElement.prototype, { hidePopover: vi.fn<() => void>() });
    });

    /** Presses the button of the first source that has these words on it, in its menu or not. */
    function press(words: string): void {
        button(words, 'main section')?.click();
    }

    /** Types in the search box. */
    function search(words: string): void {
        const box = document.querySelector<HTMLInputElement>('input[type=search]');
        if (box === null) {
            return;
        }

        box.value = words;
        box.dispatchEvent(new Event('input', { bubbles: true }));
    }

    it('shows what the user follows in its groups, and gives one another priority', async () => {
        answering({ [API.sources]: SOURCES, [`PUT ${PRIORITY}`]: answered(SHOW, { priority: 'always shown' }) });

        await draw(SourcesPage, loadSourcesPage);

        await expect
            .poll(missing('Podcasts Favorites Lock Talk: Tea Followed by: You, Hedy Favorite'))
            .toStrictEqual([]);
        expect(said()).not.toContain('Canal Weekly');
        expect(document.querySelector('a[href="/search?q=Lock+Talk+Tea"]')).not.toBeNull();

        press('Always shown');

        // It stays under the heading it had.
        await expect.poll(missing('Favorites Lock Talk: Tea Followed by: You, Hedy Always shown')).toStrictEqual([]);
        expect(sent()).toStrictEqual([[`PUT ${PRIORITY}`, { priority: 'always shown' }]]);
    });

    it('exports what the user follows now, and podcasts apart only beside something else', async () => {
        answering({
            [API.sources]: { sources: [{ ...PAPER, following: true }, SHOW] },
            [`DELETE ${FOLLOWING}`]: answered(PAPER, { active: false }),
        });

        await draw(SourcesPage, loadSourcesPage);
        await expect.poll(missing('Export all Export podcasts only')).toStrictEqual([]);

        // The first is the paper, which leaves only the podcast.
        press('Unfollow');

        await expect.poll(() => said().includes('Export podcasts only')).toBe(false);
        expect(said()).toContain('Export all');
    });

    it('lists the rest with who follows each, linked to where it is, and follows one and stops', async () => {
        answering({
            [API.sources]: SOURCES,
            [`PUT ${FOLLOWING}`]: answered(PAPER, {}),
            [`DELETE ${FOLLOWING}`]: answered(PAPER, { active: false }),
        });

        await draw(AddPage, loadAddPage);

        const row = 'Articles Canal Weekly Slow boats and those who live on them Followed by:';
        await expect.poll(missing(`${row} Grace Follow`)).toStrictEqual([]);
        expect(said()).not.toContain('Lock Talk');
        expect(document.querySelector('a[href="https://canal.example"]')).not.toBeNull();
        expect(document.querySelector('main img[src="/api/icon/canal.example"]')).not.toBeNull();

        press('Follow');
        await expect.poll(missing(`${row} You, Grace Following`)).toStrictEqual([]);
        press('Unfollow');

        await expect.poll(missing(`${row} Grace Follow`)).toStrictEqual([]);
    });

    it('is the way on from following one, for a user who came from the welcome', async () => {
        newcomer.welcome();
        onTestFinished(() => {
            newcomer.arrive();
        });
        answering({ [API.sources]: SOURCES, [`PUT ${FOLLOWING}`]: answered(PAPER, {}) });

        await draw(AddPage, loadAddPage);
        expect(said()).not.toContain('Start reading');
        press('Follow');

        await expect.poll(missing('Start reading')).toStrictEqual([]);
    });

    it('searches the list that is showing alone', async () => {
        answering({ [API.sources]: SOURCES });

        await draw(SourcesPage, loadSourcesPage);
        search('canal');

        await expect.poll(missing('Nothing found.')).toStrictEqual([]);
        expect(said()).not.toContain('Canal Weekly');
    });

    /** Pastes a URL and presses Find. */
    function find(url: string): void {
        const box = document.querySelector<HTMLInputElement>('main form input');
        if (box === null) {
            return;
        }

        box.value = url;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.form?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    }

    it('finds what there is to follow at a URL, and follows it', async () => {
        const name = 'Bridge Review';
        const feedUrl = 'https://bridge.example/feed';
        const found: InferInput<typeof FOUND_SOURCES> = {
            found: [
                {
                    source: {
                        ...PAPER,
                        id: null,
                        kind: 'read',
                        priority: 'normal',
                        name,
                        section: null,
                        feedUrl,
                        followedBy: [],
                    },
                    latest: ['The long span', 'Rivets'],
                    newest: '2001-06-15',
                    add: { name, feedUrl, kind: 'read', cadence: 'weekly' },
                    stopped: false,
                },
            ],
        };
        const added = answered({ ...PAPER, id: 7, name, feedUrl }, {});
        answering({
            [API.sources]: { sources: [] },
            [`POST ${API.findSources}`]: found,
            [`POST ${API.settingsSources}`]: added,
            [`DELETE ${API.settingsSources}/7/following`]: { ...added, active: false },
        });

        await draw(AddPage, loadAddPage);

        // With nobody following anything, there is only the box, and nothing to go back to.
        expect(said()).not.toContain('‹ Sources');
        expect(said()).not.toContain('Add what others follow');

        find('bridge.example');
        await expect
            .poll(missing(`${name} ${PAPER.description} Latest: The long span • Rivets Follow`))
            .toStrictEqual([]);
        press('Follow');

        await expect.poll(missing('Rivets Following', '‹ Sources')).toStrictEqual([]);

        // By the id it was given.
        press('Unfollow');

        await expect.poll(missing('Rivets Follow')).toStrictEqual([]);
        expect(sent()).toStrictEqual([
            [`POST ${API.findSources}`, { url: 'bridge.example' }],
            [`POST ${API.settingsSources}`, { name, feedUrl, kind: 'read', cadence: 'weekly' }],
            [`DELETE ${API.settingsSources}/7/following`, {}],
        ]);
    });

    it('says why nothing was found at a URL', async () => {
        answering({ [API.sources]: SOURCES });

        await draw(AddPage, loadAddPage);
        find('bridge.example');

        await expect.poll(missing(`Nothing at ${API.findSources}`)).toStrictEqual([]);
    });

    /** Chooses a file that holds `text`. */
    function choose(text: string): void {
        const input = document.querySelector<HTMLInputElement>('input[type=file]');
        if (input === null) {
            return;
        }

        const files = new DataTransfer();
        files.items.add(new File([text], 'feeds.opml'));
        input.files = files.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    it('lists what is in a file from another app, and follows all of it', async () => {
        const name = 'Bridge Review';
        const feedUrl = 'https://bridge.example/feed';
        const found: InferInput<typeof FOUND_SOURCES> = {
            found: [
                {
                    source: {
                        ...PAPER,
                        id: null,
                        kind: 'read',
                        priority: 'normal',
                        name,
                        section: null,
                        feedUrl,
                        followedBy: [],
                    },
                    latest: ['Rivets'],
                    newest: new Date().toISOString().slice(0, 10),
                    add: { name, feedUrl, kind: 'read', cadence: 'weekly' },
                    stopped: false,
                },
            ],
        };
        answering({
            [API.authStatus]: { username: 'ada' },
            [`POST ${API.findSources}`]: found,
            [`POST ${API.settingsSources}/import`]: { sources: [answered({ ...PAPER, id: 7, name, feedUrl }, {})] },
        });

        await draw(ImportPage, loadImportPage);
        choose('Dear Ada,');
        await expect.poll(missing("That isn't an OPML file.", 'Choose file')).toStrictEqual([]);
        choose(`<opml><body>
            <outline text="Bridge" xmlUrl="${feedUrl}"/>
            <outline text="Paid" xmlUrl="https://paid.example/?token=hunter2"/>
        </body></opml>`);

        const row = `Articles ${name} ${PAPER.description}`;
        await expect
            .poll(
                missing(`${row} Follow`, "Can't be followed Paid Can't follow because: its address is private to you"),
            )
            .toStrictEqual([]);

        button('Follow All')?.click();

        await expect.poll(missing(`${row} Following`)).toStrictEqual([]);
        expect(said()).not.toContain('Follow All');
        expect(sent()).toStrictEqual([
            [`POST ${API.findSources}`, { url: feedUrl }],
            [`POST ${API.settingsSources}/import`, { sources: [{ name, feedUrl, kind: 'read', cadence: 'weekly' }] }],
        ]);
    });

    it('says why one could not be followed', async () => {
        answering({ [API.sources]: SOURCES });

        await draw(AddPage, loadAddPage);
        press('Follow');

        await expect.poll(missing(`Followed by: Grace Follow Nothing at ${FOLLOWING}`)).toStrictEqual([]);
    });
});
