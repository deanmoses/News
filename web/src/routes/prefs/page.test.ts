import { API, type SETTINGS } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it } from 'vitest';
import { changed } from '#lib/prefs/changed.svelte.ts';
import { answering, button, draw, mark, missing, said, sent, submit, typeIn } from '#testing/pages.ts';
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
                    'takes about 2 minutes.',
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

    it.each([
        {
            name: 'saves',
            typed: ' I live on land. ',
            request: 'PUT',
            body: { about: 'I live on land.' },
            says: 'land.',
        },
        { name: 'clears', typed: ' ', request: 'DELETE', body: {}, says: 'nothing about yourself yet' },
    ])('$name the text about the user', async ({ typed, request, body, says }) => {
        const path = `${request} ${API.settingsAbout}`;
        answering({ [API.settings]: { ...NONE, about: 'I live on a boat.' }, [path]: {} });
        await draw(PrefsPage, loadPrefsPage);

        button('Edit')?.click();
        await expect.poll(() => document.querySelector('textarea')?.value).toBe('I live on a boat.');
        typeIn('textarea', typed);
        submit();

        await expect.poll(missing(says, 'About Me')).toStrictEqual([]);
        expect(document.querySelector('textarea')).toBeNull();
        expect(sent()).toStrictEqual([[path, body]]);
    });

    it('keeps what was typed when it could not be saved, and says why', async () => {
        answering({ [API.settings]: NONE });
        await draw(PrefsPage, loadPrefsPage);

        button('Write something')?.click();
        await expect.poll(() => document.querySelector('textarea')).not.toBeNull();
        typeIn('textarea', 'I live on land.');
        submit();

        await expect.poll(missing(`Nothing at ${API.settingsAbout}`)).toStrictEqual([]);
        expect(document.querySelector('textarea')?.value).toBe('I live on land.');
    });

    it('sends only what was changed of a like', async () => {
        const path = `PATCH ${API.settingsLikes}/1`;
        answering({ [API.settings]: { ...NONE, likes: [LIKE] }, [path]: { ...LIKE, name: 'Locks' } });
        await draw(PrefsPage, loadPrefsPage);

        mark('Edit Canals')?.click();
        await expect.poll(() => document.querySelector('main form')).not.toBeNull();
        typeIn('main form input', 'Locks');
        submit();

        await expect.poll(missing('Locks How they are dug')).toStrictEqual([]);
        expect(sent()).toStrictEqual([[path, { name: 'Locks' }]]);
    });

    it('removes a like, and puts it back where it was', async () => {
        const likes = API.settingsLikes;
        answering({
            [API.settings]: { ...NONE, likes: [LIKE, { ...LIKE, id: 2, name: 'Regattas' }] },
            [`DELETE ${likes}/1`]: () => new Response(null, { status: 204 }),
            [`POST ${likes}`]: { ...LIKE, id: 3 },
            [`PUT ${likes}/order`]: {},
        });
        await draw(PrefsPage, loadPrefsPage);

        mark('Edit Canals')?.click();
        await expect.poll(() => button('Remove')).toBeDefined();
        button('Remove')?.click();

        await expect.poll(missing('Removed “Canals”.')).toStrictEqual([]);
        expect(mark('Edit Canals')).toBeNull();

        button('Undo')?.click();

        await expect.poll(() => said().includes('Removed “Canals”.')).toBe(false);
        expect(mark('Move Canals, 1 of 2, with the arrow keys')).not.toBeNull();
        expect(sent()).toStrictEqual([
            [`DELETE ${likes}/1`, {}],
            [
                `POST ${likes}`,
                { name: 'Canals', description: 'How they are dug', endsOn: null, note: null, kinds: null },
            ],
            [`PUT ${likes}/order`, { ids: [3, 2] }],
        ]);
    });

    it('scores the stories the user has again only when they ask, and says where to see it', async () => {
        answering({
            [API.settings]: NONE,
            [API.rescore]: { items: 1260, cents: 34 },
            [`POST ${API.runs}`]: () => Response.json({}, { status: 202 }),
        });
        changed.record();
        await draw(PrefsPage, loadPrefsPage);
        // 1,260 at 120 a minute is ten and a half, said to the nearest five, and the cost is not said.
        await expect.poll(missing('takes about 10 minutes.')).toStrictEqual([]);
        expect(said()).not.toContain('¢');
        expect(sent()).toStrictEqual([]);

        button('Update existing stories')?.click();

        await expect.poll(missing('Your stories are being updated. See how it is going.')).toStrictEqual([]);
        expect(button('Update existing stories')).toBeUndefined();
        expect(sent()).toStrictEqual([[`POST ${API.runs}`, { rescore: 'readingView' }]]);
    });
});
