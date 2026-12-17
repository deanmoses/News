// @vitest-environment happy-dom
import {
    type ALL_SOURCES,
    API,
    type CLOSED,
    type CONNECTIONS,
    type FOUND,
    type FOUND_SOURCES,
    type PEOPLE,
    type READING_VIEW,
    type RUNS,
    type SETTINGS,
    type Source,
    type SourceKind,
    type TRIAL,
    type WHAT_WE_READ,
} from '@news/shared';
import { type Component, mount, onMount, unmount } from 'svelte';
import type { InferInput } from 'valibot';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { goto } from '$app/navigation';
import { newcomer } from '#lib/newcomer.svelte.ts';
import { changed } from '#lib/prefs/changed.svelte.ts';
import { CLOSING, DID } from '#lib/wording.ts';
import ReadingViewLayout from './(reading)/+layout.svelte';
import { load as loadReadingView } from './(reading)/+layout.ts';
import TabPage from './(reading)/[[tab=tab]]/+page.svelte';
import SearchPage from './(reading)/search/+page.svelte';
import AboutPage from './about/+page.svelte';
import AssistantPage from './assistant/+page.svelte';
import { load as loadAssistantPage } from './assistant/+page.ts';
import InvitePage from './invite/[token]/+page.svelte';
import LoginPage from './login/+page.svelte';
import PeoplePage from './people/+page.svelte';
import { load as loadPeoplePage } from './people/+page.ts';
import PrefsPage from './prefs/+page.svelte';
import { load as loadPrefsPage } from './prefs/+page.ts';
import AddPage from './sources/add/+page.svelte';
import { load as loadAddPage } from './sources/add/+page.ts';
import ImportPage from './sources/import/+page.svelte';
import { load as loadImportPage } from './sources/import/+page.ts';
import SourcesPage from './sources/+page.svelte';
import { load as loadSourcesPage } from './sources/+page.ts';
import Within from './Within.svelte';
import StatusPage from './status/+page.svelte';
import { load as loadStatusPage } from './status/+page.ts';
import WhatWeReadPage from './what-we-read/+page.svelte';
import { load as loadWhatWeReadPage } from './what-we-read/+page.ts';

// Every page, drawn in a stand-in for a browser from what the Worker would answer. A push to main deploys, and a page
// that throws while it draws passes the type check, the lint and the tests of the logic under it. These ask only that
// each page draws and shows what it was given; what the logic does has tests of its own. All of the data is made up.

const ORIGIN = 'https://news.example';

/** The address the page is drawn at, as SvelteKit would tell it. */
const { page } = vi.hoisted(() => ({
    page: { url: new URL('https://news.example/'), params: {}, state: {}, route: { id: '/' } },
}));

// The stand-in for a browser keeps no times.
vi.mock(import('#lib/reading-view/loadTime.ts'), () => ({ reportLoadTime: vi.fn<() => void>() }));
vi.mock(import('$app/state'), () => ({ page }) as object);
// Arriving at a page is a navigation too, which the reading view learns what to search for from.
vi.mock(
    import('$app/navigation'),
    () =>
        ({
            afterNavigate: (callback: (navigation: object) => void) => {
                onMount(() => {
                    callback({ type: 'enter', to: { url: page.url } });
                });
            },
            goto: vi.fn<() => Promise<void>>(),
            refreshAll: vi.fn<() => Promise<void>>(),
        }) as object,
);

beforeEach(() => {
    visit('/');
    // Taking a page down cancels what is still fading on it, which happy-dom, unlike a browser, reports as an error.
    vi.spyOn(Animation.prototype, 'cancel').mockReturnValue();
});

function visit(address: string, params: Record<string, string> = {}): void {
    page.url = new URL(address, ORIGIN);
    page.params = params;
}

/** Has the Worker answer each path with what `answers` holds for it, and anything else with a 404. */
function answering(answers: Record<string, unknown>): void {
    vi.stubGlobal('fetch', async (address: string) => {
        const { pathname } = new URL(address, ORIGIN);
        const answer = answers[pathname];
        return answer === undefined
            ? Response.json({ errorMessage: `Nothing at ${pathname}` }, { status: 404 })
            : Response.json(answer);
    });
}

/** What a loader answers for the address being drawn. */
async function loaded(load: unknown): Promise<object> {
    const event = { url: page.url, params: page.params, untrack: <Value>(read: () => Value) => read() };
    return (load as (given: object) => Promise<object>)(event);
}

/** Draws a page until the test ends, given what its loader answered when it has one. */
async function draw(component: unknown, load?: unknown): Promise<void> {
    const data = load === undefined ? undefined : await loaded(load);
    const drawn = mount(component as Component<{ data: unknown }>, { target: document.body, props: { data } });
    onTestFinished(async () => unmount(drawn));
}

/** The first of the round buttons that a hover shows, by what it does. */
function mark(label: string): HTMLButtonElement | null {
    return document.querySelector<HTMLButtonElement>(`[aria-label="${CSS.escape(label)}"]`);
}

/** What the page says, or a part of it, its white space evened out. */
function said(within: Element = document.body): string {
    return within.textContent.replaceAll(/\s+/gv, ' ').trim();
}

/**
 * Which of `texts` the page does not say, to be polled until it is none of them, since a page asks for some of what it
 * shows only once it is there.
 */
function missing(...texts: string[]): () => string[] {
    return () => texts.filter((text) => !said().includes(text));
}

describe('the status page', () => {
    const RUN = {
        id: 1,
        startedAt: '2026-12-07T12:00:00.000Z',
        finishedAt: '2026-12-07T12:00:30.000Z',
        startedBy: 'schedule',
        state: 'good',
        error: null,
        newItems: 5,
        scored: 5,
        unscored: 0,
        stopped: [],
        groupingStopped: null,
    } satisfies InferInput<typeof RUNS>['runs'][number];

    it('shows runs of every kind, and what went wrong in each', async () => {
        const runs: InferInput<typeof RUNS> = {
            runs: [
                { ...RUN, id: 4, startedBy: 'user', state: 'running', finishedAt: null, newItems: null },
                {
                    ...RUN,
                    id: 3,
                    startedBy: 'hand',
                    state: 'failed',
                    unscored: 2,
                    stopped: ['overloaded'],
                    groupingStopped: 'no answer',
                },
                { ...RUN, id: 2, state: 'failed', error: 'The database is away', scored: null },
                { ...RUN, newItems: 7 },
            ],
            troubles: [
                { source: 'Canal Weekly', subject: 'feed', error: 'HTTP 503', since: '2026-12-03', hasAnswered: true },
                {
                    source: 'Bridge Review',
                    subject: 'feed',
                    error: 'HTTP 404',
                    since: '2026-12-03',
                    hasAnswered: false,
                },
                { source: 'Lock Talk', subject: 'apple', error: 'no show', since: '2026-12-03', hasAnswered: true },
            ],
            missed: '2026-12-08T12:00:00.000Z',
            next: '2026-12-09T12:00:00.000Z',
        };
        answering({ [API.runs]: runs });

        await draw(StatusPage, loadStatusPage);

        await expect
            .poll(
                missing(
                    'The check due Tue, Dec 8 @',
                    'Mon, Dec 7 @',
                    'Checking…',
                    'started by a user',
                    '2 stories not scored',
                    'Canal Weekly No answer since Dec 3: HTTP 503',
                    'Bridge Review Has never answered: HTTP 404',
                    'Lock Talk No episodes from Apple Podcasts since Dec 3: no show',
                    'Scoring: overloaded',
                    'Grouping: no answer',
                    'The database is away',
                ),
            )
            .toStrictEqual([]);
        // An earlier check that went well is no news.
        expect(said()).not.toContain('7 new stories');
    });

    it('says so when there has been no run, and names no time', async () => {
        answering({ [API.runs]: { troubles: [], runs: [], missed: null, next: null } });

        await draw(StatusPage, loadStatusPage);

        await expect
            .poll(
                missing('The system checks for new stories every day. ', 'Check now', 'There have been no checks yet.'),
            )
            .toStrictEqual([]);
    });

    it('says when the next run is, by the clock where the user is', async () => {
        const next = new Date();
        next.setDate(next.getDate() + 1);
        next.setHours(5, 0, 0, 0);
        answering({ [API.runs]: { troubles: [], runs: [RUN], missed: null, next: next.toISOString() } });

        await draw(StatusPage, loadStatusPage);

        const zone = next.toLocaleTimeString('en-US', { timeZoneName: 'short' }).split(' ').at(-1) ?? '';
        await expect.poll(missing(`new stories every day at 5am ${zone}.`)).toStrictEqual([]);
    });
});

describe('the assistant page', () => {
    type Connections = InferInput<typeof CONNECTIONS>['connections'];

    const ASSISTANT = {
        id: 'a',
        app: 'Example Assistant',
        access: 'full',
        since: '2026-12-02T12:00:00.000Z',
        site: 'assistant.example',
        lastUsed: '2026-12-04T12:00:00.000Z',
    } satisfies Connections[number];

    it('says what to ask an AI and how to connect one', async () => {
        answering({ [API.connections]: { connections: [] } });

        await draw(AssistantPage, loadAssistantPage);

        await expect
            .poll(
                missing(
                    'Manage your news by talking to an AI',
                    'Add the site you just suggested to my sources',
                    'Nothing is connected yet.',
                    'For example, you can ask',
                    'How to connect Claude',
                    `${ORIGIN}/mcp`,
                ),
            )
            .toStrictEqual([]);
        expect(said()).not.toContain('Disconnect');
    });

    it('lists those connected', async () => {
        const connections: Connections = [
            ASSISTANT,
            { ...ASSISTANT, id: 'b', app: 'Example User', access: 'read', lastUsed: new Date().toISOString() },
        ];
        answering({ [API.connections]: { connections } });

        await draw(AssistantPage, loadAssistantPage);

        await expect
            .poll(
                missing(
                    'Example Assistant Can make changes, last used Dec 4',
                    'Example User Can only read, last used today at',
                ),
            )
            .toStrictEqual([]);
        expect(said()).not.toContain('from assistant.example');
    });

    it('tells two of the same name apart', async () => {
        const connections: Connections = [
            ASSISTANT,
            { ...ASSISTANT, id: 'b', since: '2026-12-01T12:00:00.000Z', site: null },
        ];
        answering({ [API.connections]: { connections } });

        await draw(AssistantPage, loadAssistantPage);

        await expect
            .poll(missing('Connected Dec 2 from assistant.example', 'Connected Dec 1 from a computer'))
            .toStrictEqual([]);
    });
});

type Settings = InferInput<typeof SETTINGS>;

const NONE: Settings = { sources: [], about: null, likes: [], dislikes: [] };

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
        [...document.querySelectorAll<HTMLButtonElement>('main section button')]
            .find((button) => button.textContent.trim() === words)
            ?.click();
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
        answering({ [API.sources]: SOURCES, [PRIORITY]: answered(SHOW, { priority: 'always shown' }) });

        await draw(SourcesPage, loadSourcesPage);

        await expect
            .poll(missing('Podcasts Favorites Lock Talk: Tea Followed by: You, Hedy Favorite'))
            .toStrictEqual([]);
        expect(said()).not.toContain('Canal Weekly');
        expect(document.querySelector('a[href="/search?q=Lock+Talk+Tea"]')).not.toBeNull();

        press('Always shown');

        // It stays under the heading it had.
        await expect.poll(missing('Favorites Lock Talk: Tea Followed by: You, Hedy Always shown')).toStrictEqual([]);
    });

    it('exports what the user follows now, and podcasts apart only beside something else', async () => {
        answering({
            [API.sources]: { sources: [{ ...PAPER, following: true }, SHOW] },
            [FOLLOWING]: answered(PAPER, { active: false }),
        });

        await draw(SourcesPage, loadSourcesPage);
        await expect.poll(missing('Export all Export podcasts only')).toStrictEqual([]);

        // The first is the paper, which leaves only the podcast.
        press('Unfollow');

        await expect.poll(() => said().includes('Export podcasts only')).toBe(false);
        expect(said()).toContain('Export all');
    });

    it('lists the rest with who follows each, linked to where it is, and follows one and stops', async () => {
        const answers: Record<string, unknown> = { [API.sources]: SOURCES, [FOLLOWING]: answered(PAPER, {}) };
        answering(answers);

        await draw(AddPage, loadAddPage);

        const row = 'Articles Canal Weekly Slow boats and those who live on them Followed by:';
        await expect.poll(missing(`${row} Grace Follow`)).toStrictEqual([]);
        expect(said()).not.toContain('Lock Talk');
        expect(document.querySelector('a[href="https://canal.example"]')).not.toBeNull();
        expect(document.querySelector('main img[src="/api/icon/canal.example"]')).not.toBeNull();

        press('Follow');
        await expect.poll(missing(`${row} You, Grace Following`)).toStrictEqual([]);
        answers[FOLLOWING] = answered(PAPER, { active: false });
        press('Unfollow');

        await expect.poll(missing(`${row} Grace Follow`)).toStrictEqual([]);
    });

    it('is the way on from following one, for a user who came from the welcome', async () => {
        newcomer.welcome();
        onTestFinished(() => {
            newcomer.arrive();
        });
        answering({ [API.sources]: SOURCES, [FOLLOWING]: answered(PAPER, {}) });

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
            [API.findSources]: found,
            [API.settingsSources]: added,
            [`${API.settingsSources}/7/following`]: { ...added, active: false },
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
            [API.findSources]: found,
            [`${API.settingsSources}/import`]: { sources: [answered({ ...PAPER, id: 7, name, feedUrl }, {})] },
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

        [...document.querySelectorAll('button')]
            .find(({ textContent }) => textContent.trim() === 'Follow All')
            ?.click();

        await expect.poll(missing(`${row} Following`)).toStrictEqual([]);
        expect(said()).not.toContain('Follow All');
    });

    it('says why one could not be followed', async () => {
        answering({ [API.sources]: SOURCES });

        await draw(AddPage, loadAddPage);
        press('Follow');

        await expect.poll(missing(`Followed by: Grace Follow Nothing at ${FOLLOWING}`)).toStrictEqual([]);
    });
});

describe('the people page', () => {
    const GRACE = { username: 'grace', following: false, followsYou: true };

    it('lists everyone, says who follows the user, and follows one', async () => {
        const people: InferInput<typeof PEOPLE> = {
            people: [GRACE, { username: 'hedy', following: true, followsYou: false }],
        };
        answering({ [API.people]: people, [`${API.people}/grace/following`]: { ...GRACE, following: true } });

        await draw(PeoplePage, loadPeoplePage);

        await expect.poll(missing('Grace Follows you Follow', 'Hedy Unfollow')).toStrictEqual([]);

        document.querySelector<HTMLButtonElement>('main > ul button')?.click();

        await expect.poll(missing('Grace Follows you Unfollow')).toStrictEqual([]);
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

describe('the page of what we are reading', () => {
    type WhatWeRead = InferInput<typeof WHAT_WE_READ>;

    const CANAL = {
        id: 'canal',
        ids: ['canal', 'canal-again'],
        tab: 'read',
        link: 'https://paper.example/canal',
        title: 'A canal reopens',
        source: 'Paper',
        publishedOn: '2025-12-07',
        image: null,
        icon: null,
        also: [{ source: 'Letter', link: 'https://letter.example/canal', tab: 'read' }],
        readBy: ['grace', 'hedy'],
        youRead: false,
    } satisfies WhatWeRead['items'][number];
    const BRIDGE = { ...CANAL, id: 'bridge', ids: ['bridge'], title: 'A bridge closes', also: [] };

    function button(name: string): HTMLButtonElement | undefined {
        return [...document.querySelectorAll('button')].find(({ textContent }) => textContent.trim() === name);
    }

    it('names everyone who read each thing, and the user once they say they have', async () => {
        const items = [CANAL, { ...BRIDGE, readBy: [], youRead: true }];
        answering({ [API.whatWeRead]: { items, next: null } satisfies WhatWeRead, [API.itemState]: {} });

        await draw(WhatWeReadPage, loadWhatWeReadPage);

        await expect
            .poll(
                missing(
                    `Paper · Dec 7, 2025 A canal reopens Also: Letter Grace and Hedy ${DID} this`,
                    `A bridge closes You ${DID} this`,
                ),
            )
            .toStrictEqual([]);
        expect(button('More')).toBeUndefined();

        expect(mark(CLOSING.skipped.label)).toBeNull();
        mark(CLOSING.read.label)?.click();
        await expect.poll(missing(`You, Grace, and Hedy ${DID} this`)).toStrictEqual([]);

        expect(mark(CLOSING.read.label)).toBeNull();
        mark('Restore')?.click();
        await expect.poll(missing(`Grace and Hedy ${DID} this`)).toStrictEqual([]);
    });

    it('says why the user could not be said to have read one', async () => {
        answering({ [API.whatWeRead]: { items: [CANAL], next: null } satisfies WhatWeRead });

        await draw(WhatWeReadPage, loadWhatWeReadPage);
        mark(CLOSING.read.label)?.click();

        await expect.poll(missing(`Grace and Hedy ${DID} this Nothing at ${API.itemState}`)).toStrictEqual([]);
    });

    it('fetches the rest in parts, and lists what comes twice once', async () => {
        answering({ [API.whatWeRead]: { items: [CANAL], next: 50 } satisfies WhatWeRead });
        await draw(WhatWeReadPage, loadWhatWeReadPage);
        expect(said()).not.toContain('A bridge closes');

        answering({ [API.whatWeRead]: { items: [CANAL, BRIDGE], next: null } satisfies WhatWeRead });
        button('More')?.click();

        await expect.poll(missing('A bridge closes')).toStrictEqual([]);
        expect(said().split('A canal reopens')).toHaveLength(2);
        expect(button('More')).toBeUndefined();
    });

    it('says so when nobody has read anything', async () => {
        answering({ [API.whatWeRead]: { items: [], next: null } satisfies WhatWeRead });

        await draw(WhatWeReadPage, loadWhatWeReadPage);

        await expect.poll(missing(`Nobody has ${DID} anything yet.`)).toStrictEqual([]);
    });
});

describe('the menu', () => {
    function menu(): Element | null {
        return document.querySelector('nav[aria-label="Pages"]');
    }

    function logOut(): void {
        [...document.querySelectorAll('button')].find(({ textContent }) => textContent.trim() === 'Log out')?.click();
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
        ]);
        expect(menu()?.querySelector('[aria-current="page"]')?.textContent.trim()).toBe('People');
        expect(document.querySelector('h1')?.textContent).toBe('People');
    });

    it('logs out, and goes to the login page', async () => {
        const assign = vi.spyOn(location, 'assign').mockReturnValue();
        answering({ [API.logout]: {} });

        logOut();

        await expect.poll(() => assign.mock.calls).toStrictEqual([['/login']]);
    });

    it('says why, and offers it again, when logging out fails', async () => {
        const assign = vi.spyOn(location, 'assign').mockReturnValue();

        logOut();

        await expect.poll(missing(`Nothing at ${API.logout}`, 'Log out')).toStrictEqual([]);
        expect(assign).not.toHaveBeenCalled();
    });
});

describe('the preferences page', () => {
    const LIKE = {
        id: 1,
        name: 'Canals',
        description: 'How they are dug',
        endsOn: null,
        note: null,
        kinds: null,
    } satisfies Settings['likes'][number];

    it('shows what the news is chosen by, what has ended too, but not a note that the scorer is not told', async () => {
        answering({
            [API.settings]: {
                ...NONE,
                about: 'I live on a boat.',
                likes: [
                    { ...LIKE, note: 'A private note' },
                    { ...LIKE, id: 2, name: 'Regattas', endsOn: '2999-02-28', kinds: ['watch'] },
                    { ...LIKE, id: 3, name: 'Last summer', endsOn: '2001-06-15' },
                ],
                dislikes: [
                    { id: 1, name: 'Weather', description: 'Even local', kinds: ['read', 'watch'] },
                    { id: 2, name: 'Adverts', description: 'In disguise', kinds: ['read', 'watch', 'listen'] },
                ],
            },
        });

        await draw(PrefsPage, loadPrefsPage);

        await expect
            .poll(
                missing(
                    'About Me I live on a boat.',
                    'Canals How they are dug',
                    'Regattas • until Feb 28, 2999 • videos only',
                    'Weather • articles and videos only Even local',
                    'Adverts In disguise',
                    'removed from your news',
                ),
            )
            .toStrictEqual([]);
        expect(said()).toContain('Last summer • ended Jun 15, 2001');
        expect(said()).not.toContain('A private note');
    });

    it('adds a ready-made one as the user edits it, and then offers to update what they have', async () => {
        const added = { id: 7, name: 'Sports', description: 'Scores, but not chess', kinds: null };
        answering({
            [API.settings]: NONE,
            [API.settingsDislikes]: added,
            [API.rescore]: { items: 130, cents: 4 },
        });
        await draw(PrefsPage, loadPrefsPage);
        const sports = [...document.querySelectorAll('li')].find((row) => said(row).startsWith('Sports'));

        sports?.querySelector('button')?.click();

        await expect.poll(() => sports?.querySelector('input')?.value).toBe('Sports');
        // Nothing is saved until it is said to be done.
        expect(said()).toContain('no dislikes yet');

        sports?.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));

        await expect
            .poll(
                missing(
                    'Sports Scores, but not chess',
                    'New stories will follow your changes',
                    'about 3 minutes and costs 4¢',
                ),
            )
            .toStrictEqual([]);
        expect(said()).not.toContain('no dislikes yet');
        expect(said()).not.toContain('Scores, teams');
    });

    it('moves a like with the arrow keys on its handle, which stays in focus', async () => {
        answering({
            [API.settings]: { ...NONE, likes: [LIKE, { ...LIKE, id: 2, name: 'Regattas' }] },
            [`${API.settingsLikes}/order`]: {},
            [API.rescore]: { items: 130, cents: 4 },
        });
        await draw(PrefsPage, loadPrefsPage);
        const handle = document.querySelector<HTMLElement>('[aria-label^="Move Canals"]');

        handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));

        await expect.poll(() => handle?.getAttribute('aria-label')).toContain('2 of 2');
        await expect.poll(() => document.activeElement === handle).toBe(true);
        await expect.poll(missing('New stories will follow your changes')).toStrictEqual([]);
    });

    it('moves a dislike too, and does not offer to update what they have for it', async () => {
        changed.update();
        const weather = { id: 1, name: 'Weather', description: 'Even local', kinds: null };
        const order = `${API.settingsDislikes}/order`;
        answering({
            [API.settings]: { ...NONE, dislikes: [weather, { ...weather, id: 2, name: 'Adverts' }] },
            [order]: {},
            [API.rescore]: { items: 130, cents: 4 },
        });
        const asked = vi.spyOn(globalThis, 'fetch');
        await draw(PrefsPage, loadPrefsPage);
        const handle = document.querySelector<HTMLElement>('[aria-label^="Move Weather"]');
        const press = (key: string): void => {
            handle?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        };

        press('ArrowDown');

        await expect.poll(() => handle?.getAttribute('aria-label')).toContain('2 of 2');

        press('ArrowUp');

        // The second order is sent only once the first is saved and done with.
        await expect.poll(() => asked.mock.calls.filter(([address]) => address === order)).toHaveLength(2);
        expect(said()).not.toContain('New stories will follow your changes');
    });

    it('has the button that adds to a section only while the section is unfolded', async () => {
        answering({ [API.settings]: { ...NONE, likes: [LIKE] } });
        await draw(PrefsPage, loadPrefsPage);
        const adding = (): HTMLButtonElement | undefined =>
            [...document.querySelectorAll('button')].find((one) => said(one) === 'Add a like');
        const likes = [...document.querySelectorAll('details')].find((one) => said(one).startsWith('Likes'));
        expect(likes?.open).toBe(false);
        expect(adding()).toBeUndefined();

        likes?.setAttribute('open', '');

        await expect.poll(adding).toBeDefined();
        adding()?.click();
        await expect.poll(() => likes?.querySelector('form')).not.toBeNull();
    });

    it('says so when the user has said nothing', async () => {
        answering({ [API.settings]: NONE });

        await draw(PrefsPage, loadPrefsPage);

        await expect.poll(missing('nothing about yourself yet', 'no likes yet', 'no dislikes yet')).toStrictEqual([]);
    });
});

describe('the reading view', () => {
    type View = InferInput<typeof READING_VIEW>;

    const LINE = {
        ids: ['line'],
        link: 'https://paper.example/line',
        title: 'A line',
        source: 'Paper',
        publishedOn: '2026-12-07',
        readBy: [],
    };
    const LEFT_OUT: View['leftOut'] = [
        {
            reason: 'Lower ranked',
            items: [
                {
                    ...LINE,
                    id: 'low',
                    title: 'A dull canal',
                    why: 'Nothing new in it',
                    duplicateOf: null,
                    readBy: ['ada'],
                },
                {
                    ...LINE,
                    id: 'again',
                    title: 'The bridge once more',
                    why: '',
                    duplicateOf: { link: 'https://paper.example/first', title: 'The bridge first', source: 'Letter' },
                },
            ],
        },
    ];

    /** Items of one tab, each with all that an item can have. */
    function items(tab: SourceKind, count: number): View['items'] {
        return Array.from({ length: count }, (_unused, index) => {
            const id = `${tab}-${String(index)}`;
            return {
                id,
                ids: [id],
                tab,
                link: `https://paper.example/${id}`,
                title: `Title of ${id}.`,
                summary: `Summary of ${id}.`,
                why: `Why ${id}.`,
                source: 'Paper',
                publishedOn: '2025-12-07',
                image: 'https://paper.example/image.jpg',
                icon: '/api/icon/paper.example',
                also: [{ source: 'Channel', link: `https://channel.example/${id}`, tab: 'watch' }],
                readBy: ['ada', 'grace'],
            };
        });
    }

    const VIEW: View = {
        // Enough articles for cards, rows and the compact list under them.
        items: [...items('read', 40), ...items('watch', 4), ...items('listen', 2)],
        leftOut: LEFT_OUT,
        hasClosed: { read: true, skipped: true },
        setup: null,
        blank: null,
        isComing: false,
        run: { at: '2026-12-07T12:00:00.000Z', health: 'failed' },
    };
    const EMPTY: View = {
        items: [],
        leftOut: [],
        hasClosed: { read: true, skipped: true },
        setup: null,
        blank: null,
        isComing: false,
        run: null,
    };

    /**
     * Draws the tab or the search that the address names, inside the layout they share, until the test ends. Answers
     * what goes to another tab.
     */
    async function drawReading(): Promise<(tab: SourceKind) => void> {
        const isSearch = page.url.pathname === '/search';
        page.route.id = isSearch ? '/(reading)/search' : '/(reading)/[[tab=tab]]';
        const drawn: { go: (params: object) => void } = mount(Within, {
            target: document.body,
            props: {
                layout: ReadingViewLayout as Component<object>,
                page: (isSearch ? SearchPage : TabPage) as Component<object>,
                data: await loaded(loadReadingView),
                params: page.params,
            },
        });
        onTestFinished(async () => unmount(drawn));
        return (tab) => {
            drawn.go({ tab });
        };
    }

    /** What each tab is called. */
    function tabs(): string[] {
        return [...document.querySelectorAll('nav[aria-label="Tabs"] a')].map((tab) => tab.textContent.trim());
    }

    /** What the tab showing is called. */
    function current(): string | undefined {
        return document.querySelector('nav[aria-label="Tabs"] a[aria-current="page"]')?.textContent.trim();
    }

    it('shows the items of the first tab in every shape, and what was left out', async () => {
        answering({ [API.readingView]: VIEW });

        await drawReading();

        await expect
            .poll(
                missing(
                    'Title of read-0.',
                    'Summary of read-0.',
                    'Title of read-39.',
                    'Paper · Dec 7, 2025',
                    'Also: ▶ Channel',
                    `Ada and Grace ${DID} this`,
                    `A dull canal Paper · Dec 7 Ada ${DID} this`,
                    'Left out',
                    'Nothing new in it',
                    'Same story as The bridge first',
                ),
            )
            .toStrictEqual([]);
        expect(document.querySelector('a[href="/status"]')?.getAttribute('title')).toBe(
            'Something went wrong with the latest check, Monday, December 7',
        );
    });

    it.each<{ address: string; tab: SourceKind; label: string }>([
        { address: '/videos', tab: 'watch', label: 'Videos' },
        { address: '/podcasts', tab: 'listen', label: 'Podcasts' },
    ])('shows $label alone at $address, without the folded sections', async ({ address, tab, label }) => {
        visit(address, { tab });
        answering({ [API.readingView]: VIEW });

        await drawReading();

        await expect.poll(missing(`Title of ${tab}-1.`)).toStrictEqual([]);
        expect(current()).toBe(label);
        expect(said()).not.toContain('Title of read-0.');
        expect(said()).not.toContain('Left out');
    });

    it('says who else has read what the user just marked read', async () => {
        answering({ [API.itemState]: {}, [API.readingView]: VIEW });
        await drawReading();
        expect(said()).not.toContain(`all ${DID} this`);

        mark(CLOSING.read.label)?.click();

        await expect.poll(missing(`You, Ada, and Grace all ${DID} this`)).toStrictEqual([]);
    });

    it('announces each story removed, in a status that was there before', async () => {
        answering({ [API.itemState]: {}, [API.readingView]: VIEW });
        await drawReading();
        const status = document.querySelector('.toast[role="status"]');
        expect(status?.textContent.trim()).toBe('');
        const close = (): void => mark(CLOSING.skipped.label)?.click();

        close();
        await expect.poll(() => status?.textContent).toContain('Removed');
        const first = status?.firstElementChild;
        close();

        await expect.poll(() => status?.firstElementChild === first).toBe(false);
        expect(status?.textContent).toContain('Removed');
        expect(status?.isConnected).toBe(true);
    });

    it('takes a story closed in one tab out of the others too', async () => {
        visit('/videos', { tab: 'watch' });
        const ids = ['read-0', 'watch-0'];
        const all = [...items('read', 2), ...items('watch', 2)];
        answering({
            [API.itemState]: {},
            [API.readingView]: { ...VIEW, items: all.map((each) => (ids.includes(each.id) ? { ...each, ids } : each)) },
        });
        const show = await drawReading();
        await expect.poll(missing('Title of watch-0.', 'Title of watch-1.')).toStrictEqual([]);

        mark(CLOSING.read.label)?.click();
        await expect.poll(() => said().includes('Title of watch-0.')).toBe(false);
        show('read');

        await expect.poll(missing('Title of read-1.')).toStrictEqual([]);
        expect(said()).not.toContain('Title of read-0.');
    });

    it('leaves a folded section as the user left it when they come back to the first tab', async () => {
        answering({ [API.readingView]: VIEW });
        const show = await drawReading();
        const leftOut = (): HTMLDetailsElement | undefined =>
            [...document.querySelectorAll('details')].find(({ textContent }) => textContent.includes('Left out'));
        leftOut()?.toggleAttribute('open', true);
        await new Promise((resolve) => {
            setTimeout(resolve, 0);
        });

        show('watch');
        await expect.poll(leftOut).toBeUndefined();
        show('read');

        await expect.poll(() => leftOut()?.open).toBe(true);
    });

    it('says so when there is nothing in it', async () => {
        answering({ [API.readingView]: EMPTY });

        await drawReading();

        await expect
            .poll(missing("That's everything.", CLOSING.read.section, CLOSING.skipped.section))
            .toStrictEqual([]);
        expect(tabs()).toStrictEqual([]);
    });

    it('draws no folded section with nothing in it, nor calls it everything, before the first news comes', async () => {
        answering({
            [API.readingView]: { ...EMPTY, hasClosed: { read: false, skipped: false }, setup: 'preferences' },
        });

        await drawReading();

        await expect.poll(missing('Finish setting up')).toStrictEqual([]);
        expect(missing("That's everything.", 'Left out', CLOSING.read.section, CLOSING.skipped.section)()).toHaveLength(
            4,
        );
    });

    it.each<{ blank: View['blank']; says: string }>([
        { blank: 'waiting', says: 'after the next daily check, or you can check now.' },
        { blank: 'checking', says: 'Your news is on its way.' },
        { blank: 'failed', says: 'Something went wrong with the last check.' },
        { blank: 'nothing', says: 'Your sources have nothing recent. Ask your AI to suggest more.' },
        {
            blank: 'unread',
            says: `The people you follow haven't ${DID} anything yet. Follow more people or choose your own news sources.`,
        },
    ])('says why no news has ever come: $blank', async ({ blank, says }) => {
        const hasClosed = { read: false, skipped: false };
        answering({ [API.readingView]: { ...EMPTY, hasClosed, setup: 'preferences', blank } });

        await drawReading();

        await expect.poll(missing(says)).toStrictEqual([]);
        expect(said()).not.toContain('Finish setting up');
    });

    it('shows the first news by itself once it has come', async () => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        answering({ [API.readingView]: { ...EMPTY, hasClosed: { read: false, skipped: false }, blank: 'checking' } });
        await drawReading();
        await vi.advanceTimersByTimeAsync(0);
        expect(missing('Your news is on its way.')()).toStrictEqual([]);

        answering({ [API.readingView]: VIEW });
        await vi.advanceTimersByTimeAsync(3000);

        expect(missing('Title of read-0.')()).toStrictEqual([]);
        expect(said()).not.toContain('on its way');
    });

    it('is the way on from following someone, for one who came from the welcome alone', async () => {
        const PERSON = { username: 'grace', following: false, followsYou: false };
        const start = (): string | null | undefined =>
            [...document.querySelectorAll('a')].find((link) => said(link) === 'Start reading')?.getAttribute('href');
        const follow = async (): Promise<void> => {
            answering({
                [API.people]: { people: [PERSON] },
                [`${API.people}/grace/following`]: { ...PERSON, following: true },
            });
            await draw(PeoplePage, loadPeoplePage);
            [...document.querySelectorAll('button')].find((button) => said(button) === 'Follow')?.click();
            await expect.poll(missing('Unfollow')).toStrictEqual([]);
        };
        await follow();
        expect(start()).toBeUndefined();

        document.body.replaceChildren();
        answering({ [API.readingView]: { ...EMPTY, setup: 'sources' }, [API.authStatus]: { username: 'ada' } });
        await drawReading();
        await expect.poll(missing('Follow someone')).toStrictEqual([]);
        document.body.replaceChildren();
        await follow();

        expect(start()).toBe('/');
    });

    it('says so when news came and none of it made the cut', async () => {
        answering({ [API.readingView]: { ...VIEW, items: [], hasClosed: { read: false, skipped: false } } });

        await drawReading();

        await expect.poll(missing('No news made the cut today.', 'Left out')).toStrictEqual([]);
    });

    it.each<{ given: SourceKind[]; shown: string[] }>([
        { given: ['read', 'watch', 'listen'], shown: ['Articles', 'Videos', 'Podcasts'] },
        { given: ['read', 'listen'], shown: ['Articles', 'Podcasts'] },
        { given: ['watch', 'listen'], shown: ['Videos', 'Podcasts'] },
        { given: ['read'], shown: [] },
        { given: ['listen'], shown: [] },
    ])('has a tab for each kind there is of $given, and none for one alone', async ({ given, shown }) => {
        answering({ [API.readingView]: { ...VIEW, items: given.flatMap((kind) => items(kind, 1)) } });

        await drawReading();

        expect(tabs()).toStrictEqual(shown);
        // The first is showing, with the folded sections under it.
        expect(missing(`Title of ${String(given[0])}-0.`, 'Left out')()).toStrictEqual([]);
    });

    it('shows the first tab when its address names one with nothing in it', async () => {
        visit('/videos', { tab: 'watch' });
        answering({ [API.readingView]: { ...VIEW, items: [...items('read', 1), ...items('listen', 1)] } });

        await drawReading();

        expect(current()).toBe('Articles');
        expect(said()).toContain('Title of read-0.');
    });

    it('welcomes a user who follows nothing with three ways to get news, and shows no tab to be empty', async () => {
        answering({ [API.readingView]: { ...EMPTY, setup: 'sources' }, [API.authStatus]: { username: 'ada' } });

        await drawReading();

        await expect
            .poll(
                missing(
                    "Follow someone to read what they're reading, or choose your own news sources, or connect an AI to help you choose.",
                ),
            )
            .toStrictEqual([]);
        expect(document.querySelector('h1')?.getAttribute('aria-label')).toBe('Welcome, Ada!');
        const ways = [...document.querySelectorAll('main > :not(header) a')].map((way) => way.getAttribute('href'));
        expect(ways).toStrictEqual(['/people', '/sources/add', '/assistant', '/about']);
        expect(said()).not.toContain("That's everything.");
    });

    it('shows a user who has said nothing of what they like the items, and asks them to', async () => {
        answering({ [API.readingView]: { ...VIEW, setup: 'preferences' } });

        await drawReading();

        await expect.poll(missing('Finish setting up: say what you like', 'Title of read-0.')).toStrictEqual([]);
    });

    it('shows what the user closed, under its day, once its section is opened', async () => {
        const closed: InferInput<typeof CLOSED> = {
            items: [{ ...LINE, id: 'closed', state: 'read', closedAt: '2026-12-08T12:00:00.000Z' }],
            next: null,
        };
        answering({ [API.readingView]: EMPTY, [API.closed]: closed });

        await drawReading();
        [...document.querySelectorAll('details')]
            .find((section) => section.textContent.includes(CLOSING.read.section))
            ?.toggleAttribute('open', true);

        await expect.poll(missing('Dec 8', 'A line Paper · Dec 7')).toStrictEqual([]);
    });

    it('shows what a search found, in each of its sections', async () => {
        const found: InferInput<typeof FOUND> = {
            items: [{ ...LINE, id: 'found', title: 'A canal that made the cut' }],
            leftOut: LEFT_OUT,
            read: [{ ...LINE, id: 'r', title: 'A canal read', state: 'read', closedAt: '2026-12-08T12:00:00.000Z' }],
            skipped: [
                { ...LINE, id: 's', title: 'A canal skipped', state: 'skipped', closedAt: '2026-12-09T12:00:00.000Z' },
            ],
            more: true,
        };
        visit('/search?q=canal');
        answering({ [API.readingView]: EMPTY, [API.search]: found });

        await drawReading();

        await expect
            .poll(
                missing(
                    'A canal that made the cut',
                    'A dull canal',
                    'Dec 8',
                    'A canal read',
                    'Dec 9',
                    'A canal skipped',
                    'There are more.',
                ),
            )
            .toStrictEqual([]);
    });

    describe('under a trial', () => {
        const TRIED: InferInput<typeof TRIAL> = {
            id: 3,
            state: 'ready',
            startedAt: '2026-12-07T12:00:00.000Z',
            note: 'More canals',
            proposal: {},
            error: null,
            scored: 46,
            unscored: 0,
            stopped: [],
            comparison: null,
        };
        /** The reading view as it is, which the trial's differs from. */
        const LIVE: View = {
            items: [],
            leftOut: [],
            hasClosed: { read: true, skipped: true },
            setup: null,
            blank: null,
            isComing: false,
            run: null,
        };

        /** Draws the trial's reading view, with `decide` to answer accepting or rejecting it. */
        async function tried(decide: () => Promise<Response>): Promise<void> {
            visit('/?trial=3');
            answering({ [API.trial]: TRIED, [API.trialReadingView]: VIEW, [API.readingView]: LIVE });
            const read = fetch;
            vi.stubGlobal('fetch', async (address: string, init?: RequestInit) =>
                init?.method === undefined ? read(address, init) : decide(),
            );
            await drawReading();
            await expect.poll(missing('Trial More canals', 'Accept', 'Title of read-0.')).toStrictEqual([]);
        }

        function button(name: 'Accept' | 'Reject'): HTMLButtonElement | undefined {
            return [...document.querySelectorAll('button')].find(({ textContent }) => textContent.trim() === name);
        }

        it('says it is saving the moment the trial is accepted, and then that it has', async () => {
            const { promise, resolve } = Promise.withResolvers<Response>();
            await tried(async () => promise);

            button('Accept')?.click();

            await expect.poll(missing('Saving your new preferences…')).toStrictEqual([]);
            expect(button('Accept')).toBeUndefined();

            resolve(new Response(null, { status: 204 }));

            await expect.poll(missing('Your new preferences are saved')).toStrictEqual([]);
            await expect.poll(() => document.querySelector('aside')).toBeNull();
            expect(goto).toHaveBeenLastCalledWith('/', expect.objectContaining({ replace: true }));
        });

        it('offers both again, and says why, when the trial could not be accepted', async () => {
            await tried(async () => Response.json({ errorMessage: 'The preferences have changed' }, { status: 409 }));

            button('Accept')?.click();

            await expect.poll(missing('The preferences have changed', 'Reject', 'Accept')).toStrictEqual([]);
            expect(said()).toContain('Title of read-0.');
        });

        it('goes back to the reading view as it is when the trial is rejected', async () => {
            await tried(async () => new Response(null, { status: 204 }));

            button('Reject')?.click();

            await expect.poll(missing("That's everything.")).toStrictEqual([]);
            await expect.poll(() => document.querySelector('aside')).toBeNull();
            expect(said()).not.toContain('Title of read-0.');
        });
    });

    it('loads the page afresh when the trial is rejected and the reading view as it is cannot be fetched', async () => {
        const assign = vi.spyOn(location, 'assign').mockReturnValue();
        visit('/?trial=3');
        answering({
            [API.trial]: {
                id: 3,
                state: 'ready',
                startedAt: '2026-12-07T12:00:00.000Z',
                note: null,
                proposal: {},
                error: null,
                scored: 1,
                unscored: 0,
                stopped: [],
                comparison: null,
            } satisfies InferInput<typeof TRIAL>,
            [API.trialReadingView]: VIEW,
        });
        await drawReading();

        [...document.querySelectorAll('button')].find(({ textContent }) => textContent.trim() === 'Reject')?.click();

        await expect.poll(() => assign.mock.calls).toStrictEqual([['/']]);
    });

    it('says when the trial its address names is gone', async () => {
        visit('/?trial=3');
        answering({ [API.readingView]: VIEW });

        await drawReading();

        await expect.poll(missing('That trial is no longer there.', 'Title of read-0.')).toStrictEqual([]);

        [...document.querySelectorAll('button')].find(({ textContent }) => textContent.trim() === 'Close')?.click();

        await expect.poll(() => document.querySelector('aside')).toBeNull();
        expect(goto).toHaveBeenLastCalledWith('/', expect.objectContaining({ replace: true }));
    });
});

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

describe('the about page', () => {
    it('says what the site is and what it goes by', async () => {
        visit('/about');

        await draw(AboutPage);

        await expect
            .poll(
                missing(
                    'This is a slow newsreader.',
                    'Rank by interest not date',
                    'Oldies but goodies',
                    'By invitation only',
                ),
            )
            .toStrictEqual([]);
    });
});

describe('the invite page', () => {
    it('offers to create a passkey for the one invited', async () => {
        visit('/invite/abc', { token: 'abc' });
        answering({ [API.checkInvite]: { username: 'ada' } });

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
