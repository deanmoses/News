import { API, type CLOSED, type FOUND, type SourceKind, TAUGHT_AFTER } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { watchOpens } from '#lib/reading-view/opening.ts';
import { CLOSING, DID, inALine, RESTORING } from '#lib/wording.ts';
import { answering, button, draw, mark, missing, said, sent, swipe, visit } from '#testing/pages.ts';
import { EMPTY, LEFT_OUT, LINE, VIEW, type View, current, drawReading, items, tabs } from '#testing/reading-view.ts';
import PeoplePage from '../people/+page.svelte';
import { load as loadPeoplePage } from '../people/+page.ts';

/** The folded section with this label, when it is there. */
function fold(label: string): HTMLDetailsElement | undefined {
    return [...document.querySelectorAll('details')].find((one) => said(one.querySelector('summary') ?? one) === label);
}

describe('the reading view', () => {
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
                    'Also: Channel',
                    `Ada and Grace ${DID} this`,
                    `A dull canal Paper · Dec 7 Ada ${DID} this`,
                    'Left out',
                    'Nothing new in it',
                    'Same story as The bridge first',
                ),
            )
            .toStrictEqual([]);
        // A version of another kind is marked as that, and no story of the tab is, which says the kind itself.
        expect(
            new Set(
                [...document.querySelectorAll('[role="img"][aria-label="Video"]')].map((kind) =>
                    kind.parentElement?.textContent.trim(),
                ),
            ),
        ).toStrictEqual(new Set(['Channel']));
        expect(document.querySelector('a[href="/status"]')?.getAttribute('title')).toBe(
            'Something went wrong with the latest check, Monday, December 7',
        );
    });

    it('says what each way of closing means to one who has closed little', async () => {
        answering({ [API.readingView]: { ...VIEW, timesDone: { read: 0, skipped: 0, restore: 0, retract: 0 } } });

        await drawReading();

        await expect.poll(missing(inALine(CLOSING.read.means), inALine(CLOSING.skipped.means))).toStrictEqual([]);
        expect(mark(CLOSING.read.label)?.title).toBe('');
    });

    it.each([
        { who: 'one who has restored little', done: 0, says: true },
        { who: 'one who has restored enough', done: TAUGHT_AFTER, says: false },
    ])('says what Restore means in a closed list to $who: $says', async ({ done, says }) => {
        const timesDone = { ...VIEW.timesDone, restore: done };
        answering({ [`PUT ${API.itemState}`]: {}, [API.readingView]: { ...VIEW, timesDone } });
        await drawReading();
        const closed = (): string => said(fold(CLOSING.read.section) ?? document.createElement('p'));

        mark(CLOSING.read.label)?.click();

        await expect.poll(closed).toContain('Title of read-0.');
        expect(closed().includes(inALine(RESTORING.means))).toBe(says);
    });

    it('names each way of closing in a tooltip, and no more, for one who has closed enough', async () => {
        answering({ [API.readingView]: VIEW });

        await drawReading();

        await expect.poll(missing('Title of read-0.')).toStrictEqual([]);
        expect(missing(inALine(CLOSING.read.means), inALine(CLOSING.skipped.means))()).toHaveLength(2);
        expect(mark(CLOSING.read.label)?.title).toBe(CLOSING.read.label);
    });

    it.each<{ address: string; tab: SourceKind; label: string }>([
        { address: '/videos', tab: 'watch', label: 'Videos' },
        { address: '/podcasts', tab: 'listen', label: 'Podcasts' },
    ])(
        'shows $label alone at $address, with nothing of another kind folded under them',
        async ({ address, tab, label }) => {
            visit(address, { tab });
            answering({ [API.readingView]: VIEW });

            await drawReading();

            await expect.poll(missing(`Title of ${tab}-1.`)).toStrictEqual([]);
            expect(current()).toBe(label);
            expect(said()).not.toContain('Title of read-0.');
            expect(said()).not.toContain('Left out');
        },
    );

    it('says who else has read what the user just marked read', async () => {
        answering({ [`PUT ${API.itemState}`]: {}, [API.readingView]: VIEW });
        await drawReading();
        expect(said()).not.toContain(`all ${DID} this`);

        mark(CLOSING.read.label)?.click();

        await expect.poll(missing(`You, Ada, and Grace all ${DID} this`)).toStrictEqual([]);
        expect(sent()).toStrictEqual([[`PUT ${API.itemState}`, { ids: ['read-0'], state: 'read', place: 'tab' }]]);
    });

    it('closes a story that is swiped, and puts it back', async () => {
        const closed = `PUT ${API.itemState}`;
        const restored = `DELETE ${API.itemState}`;
        answering({ [closed]: {}, [restored]: {}, [API.readingView]: VIEW });
        await drawReading();

        swipe(document.querySelector('a[href="https://paper.example/read-0"]'), -200);

        // Where it is listed as closed, it has no summary.
        await expect.poll(() => said().includes('Summary of read-0.')).toBe(false);
        button('Undo')?.click();

        await expect.poll(missing('Summary of read-0.')).toStrictEqual([]);
        await expect.poll(sent).toStrictEqual([
            [closed, { ids: ['read-0'], state: 'skipped', place: 'tab' }],
            [restored, { ids: ['read-0'], as: 'undo' }],
        ]);
    });

    it('announces each story removed, in a status that was there before', async () => {
        answering({ [`PUT ${API.itemState}`]: {}, [API.readingView]: VIEW });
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
        expect(sent()).toStrictEqual([
            [`PUT ${API.itemState}`, { ids: ['read-0'], state: 'skipped', place: 'tab' }],
            [`PUT ${API.itemState}`, { ids: ['read-1'], state: 'skipped', place: 'tab' }],
        ]);
    });

    it('takes a story closed in one tab out of the others too', async () => {
        visit('/videos', { tab: 'watch' });
        const ids = ['read-0', 'watch-0'];
        const all = [...items('read', 2), ...items('watch', 2)];
        answering({
            [`PUT ${API.itemState}`]: {},
            [API.readingView]: { ...VIEW, items: all.map((each) => (ids.includes(each.id) ? { ...each, ids } : each)) },
        });
        const show = await drawReading();
        await expect.poll(missing('Title of watch-0.', 'Title of watch-1.')).toStrictEqual([]);

        mark(CLOSING.read.label)?.click();
        const closed = (): string => said(fold(CLOSING.read.section) ?? document.createElement('p'));
        await expect.poll(closed).toContain('Title of watch-0.');
        expect(said().split('Title of watch-0.')).toHaveLength(2);
        show('read');

        // Each tab lists its own version among what was closed, and nowhere else.
        await expect.poll(closed).toContain('Title of read-0.');
        expect(said().split('Title of read-0.')).toHaveLength(2);
        expect(said()).toContain('Title of read-1.');
        expect(said()).not.toContain('Title of watch-0.');
        expect(sent()).toStrictEqual([[`PUT ${API.itemState}`, { ids, state: 'read', place: 'tab' }]]);
    });

    it('leaves a folded section as the user left it when they come back to its tab, and opens it in no other', async () => {
        const video = LEFT_OUT.map((group) => ({
            ...group,
            items: group.items.map((each) => ({ ...each, id: `${each.id}-video`, tab: 'watch' as const })),
        }));
        answering({ [API.readingView]: { ...VIEW, leftOut: [...LEFT_OUT, ...video] } });
        const show = await drawReading();
        fold('Left out')?.toggleAttribute('open', true);
        await new Promise((resolve) => {
            setTimeout(resolve, 0);
        });

        show('watch');
        await expect.poll(missing('Title of watch-0.')).toStrictEqual([]);
        expect(fold('Left out')?.open).toBe(false);
        show('read');

        await expect.poll(() => fold('Left out')?.open).toBe(true);
    });

    it('folds under each tab what was left out or closed of its own kind, and keeps a tab with nothing else', async () => {
        visit('/videos', { tab: 'watch' });
        answering({
            [API.readingView]: { ...VIEW, items: items('read', 1), hasClosed: { read: ['watch'], skipped: ['read'] } },
        });

        const show = await drawReading();

        await expect.poll(missing("That's everything.")).toStrictEqual([]);
        expect(tabs()).toStrictEqual(['Articles', 'Videos']);
        expect(
            ['Left out', CLOSING.read.section, CLOSING.skipped.section].map((label) => fold(label) !== undefined),
        ).toStrictEqual([false, true, false]);

        show('read');

        await expect.poll(missing('Title of read-0.')).toStrictEqual([]);
        expect(
            ['Left out', CLOSING.read.section, CLOSING.skipped.section].map((label) => fold(label) !== undefined),
        ).toStrictEqual([true, false, true]);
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
            [API.readingView]: { ...EMPTY, hasClosed: { read: [], skipped: [] }, setup: 'preferences' },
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
        const hasClosed = { read: [], skipped: [] };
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
        answering({ [API.readingView]: { ...EMPTY, hasClosed: { read: [], skipped: [] }, blank: 'checking' } });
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
                [`PUT ${API.people}/grace/following`]: { ...PERSON, following: true },
            });
            await draw(PeoplePage, loadPeoplePage);
            button('Follow')?.click();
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
        answering({ [API.readingView]: { ...VIEW, items: [], hasClosed: { read: [], skipped: [] } } });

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
        answering({
            [API.readingView]: {
                ...EMPTY,
                items: given.flatMap((kind) => items(kind, 1)),
                hasClosed: { read: [], skipped: [] },
            },
        });

        await drawReading();

        expect(tabs()).toStrictEqual(shown);
        // The first is showing.
        expect(missing(`Title of ${String(given[0])}-0.`)()).toStrictEqual([]);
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

    it.each([
        { from: 'what was left out under a tab', address: '/', place: 'left out' },
        { from: 'a search, whichever section of it', address: '/search?q=canal', place: 'search' },
    ])('says where the user was when they open or close a story from $from', async ({ address, place }) => {
        const found: InferInput<typeof FOUND> = { items: [], leftOut: LEFT_OUT, read: [], skipped: [], more: false };
        visit(address);
        answering({ [`PUT ${API.itemState}`]: {}, [API.readingView]: VIEW, [API.search]: found });
        onTestFinished(watchOpens());
        await drawReading();
        await expect.poll(() => fold('Left out')).toBeDefined();
        fold('Left out')?.toggleAttribute('open', true);
        const dull = (): HTMLLIElement | undefined =>
            [...(fold('Left out')?.querySelectorAll('li') ?? [])].find((one) => said(one).includes('A dull canal'));
        await expect.poll(dull).toBeDefined();
        const row = dull();

        row?.querySelector('a')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        row?.querySelector<HTMLButtonElement>(`[aria-label="${CSS.escape(CLOSING.read.label)}"]`)?.click();

        const opened = { link: 'https://paper.example/line', place };
        await expect.poll(sent).toStrictEqual([
            [`POST ${API.itemOpens}`, opened],
            [`PUT ${API.itemState}`, { ids: LINE.ids, state: 'read', place }],
        ]);
    });

    it('shows what a search found, in each of its sections', async () => {
        const found: InferInput<typeof FOUND> = {
            items: [{ ...LINE, id: 'found', tab: 'watch', title: 'A canal that made the cut' }],
            leftOut: LEFT_OUT,
            read: [
                {
                    ...LINE,
                    id: 'r',
                    tab: 'listen',
                    title: 'A canal read',
                    state: 'read',
                    closedAt: '2026-12-08T12:00:00.000Z',
                },
            ],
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
        // Of every kind together, so a video and a podcast are each marked, and an article is not.
        expect(
            [...document.querySelectorAll('li')].flatMap((row) => {
                const kind = row.querySelector('[role="img"]')?.getAttribute('aria-label');
                return kind === null || kind === undefined
                    ? []
                    : [`${kind}: ${row.querySelector('a')?.textContent ?? ''}`];
            }),
        ).toStrictEqual(['Video: A canal that made the cut', 'Podcast: A canal read']);
    });
});
