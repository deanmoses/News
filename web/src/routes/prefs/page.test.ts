import { API, type SETTINGS } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it } from 'vitest';
import { changed } from '#lib/prefs/changed.svelte.ts';
import { answering, button, draw, missing, said, sent } from '#testing/pages.ts';
import PrefsPage from './+page.svelte';
import { load as loadPrefsPage } from './+page.ts';

type Settings = InferInput<typeof SETTINGS>;

const NONE: Settings = { sources: [], about: null, likes: [], dislikes: [] };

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
            [`POST ${API.settingsDislikes}`]: added,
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
        expect(sent()).toStrictEqual([
            [
                `POST ${API.settingsDislikes}`,
                { name: 'Sports', description: 'Scores, teams, leagues, athletes.', kinds: null },
            ],
        ]);
    });

    it('moves a like with the arrow keys on its handle, which stays in focus', async () => {
        answering({
            [API.settings]: { ...NONE, likes: [LIKE, { ...LIKE, id: 2, name: 'Regattas' }] },
            [`PUT ${API.settingsLikes}/order`]: {},
            [API.rescore]: { items: 130, cents: 4 },
        });
        await draw(PrefsPage, loadPrefsPage);
        const handle = document.querySelector<HTMLElement>('[aria-label^="Move Canals"]');

        handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));

        await expect.poll(() => handle?.getAttribute('aria-label')).toContain('2 of 2');
        await expect.poll(() => document.activeElement === handle).toBe(true);
        await expect.poll(missing('New stories will follow your changes')).toStrictEqual([]);
        expect(sent()).toStrictEqual([[`PUT ${API.settingsLikes}/order`, { ids: [2, 1] }]]);
    });

    it('moves a dislike too, and does not offer to update what they have for it', async () => {
        changed.update();
        const weather = { id: 1, name: 'Weather', description: 'Even local', kinds: null };
        const order = `PUT ${API.settingsDislikes}/order`;
        answering({
            [API.settings]: { ...NONE, dislikes: [weather, { ...weather, id: 2, name: 'Adverts' }] },
            [order]: {},
            [API.rescore]: { items: 130, cents: 4 },
        });
        await draw(PrefsPage, loadPrefsPage);
        const handle = document.querySelector<HTMLElement>('[aria-label^="Move Weather"]');
        const press = (key: string): void => {
            handle?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        };

        press('ArrowDown');

        await expect.poll(() => handle?.getAttribute('aria-label')).toContain('2 of 2');

        press('ArrowUp');

        // The second order is sent only once the first is saved and done with.
        await expect.poll(sent).toStrictEqual([
            [order, { ids: [2, 1] }],
            [order, { ids: [1, 2] }],
        ]);
        expect(said()).not.toContain('New stories will follow your changes');
    });

    it('has the button that adds to a section only while the section is unfolded', async () => {
        answering({ [API.settings]: { ...NONE, likes: [LIKE] } });
        await draw(PrefsPage, loadPrefsPage);
        const adding = (): HTMLButtonElement | undefined => button('Add a like');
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
