import { API, TAUGHT_AFTER, type WHAT_WE_READ } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it } from 'vitest';
import { CLOSING, DID, inALine, RETRACTING } from '#lib/wording.ts';
import { answering, button, draw, mark, missing, said, sent, swipe } from '#testing/pages.ts';
import WhatWeReadPage from './+page.svelte';
import { load as loadWhatWeReadPage } from './+page.ts';

/** One who is told nothing more, having done each thing often enough. */
const TAUGHT = { read: TAUGHT_AFTER, skipped: TAUGHT_AFTER, restore: TAUGHT_AFTER, retract: TAUGHT_AFTER };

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
        also: [{ id: 'letter', source: 'Letter', link: 'https://letter.example/canal', tab: 'read' }],
        readBy: ['grace', 'hedy'],
        youRead: false,
    } satisfies WhatWeRead['items'][number];
    const BRIDGE = { ...CANAL, id: 'bridge', ids: ['bridge'], title: 'A bridge closes', also: [] };

    it('names everyone who read each thing, and the user once they say they have', async () => {
        const items = [CANAL, { ...BRIDGE, readBy: [], youRead: true }];
        answering({
            [API.whatWeRead]: { items, next: null, timesDone: TAUGHT } satisfies WhatWeRead,
            [`PUT ${API.itemState}`]: {},
            [`DELETE ${API.itemState}`]: {},
        });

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
        expect(sent()).toStrictEqual([
            [`PUT ${API.itemState}`, { ids: CANAL.ids, state: 'read', place: 'what we read' }],
            [`DELETE ${API.itemState}`, { ids: CANAL.ids, as: 'retract' }],
        ]);
    });

    it('says what saying so and taking it back mean, until the user has done each enough', async () => {
        const items = [CANAL, { ...BRIDGE, youRead: true }];
        const timesDone = { ...TAUGHT, read: 0, retract: TAUGHT_AFTER - 1 };
        answering({
            [API.whatWeRead]: { items, next: null, timesDone } satisfies WhatWeRead,
            [`DELETE ${API.itemState}`]: {},
        });

        await draw(WhatWeReadPage, loadWhatWeReadPage);

        await expect.poll(missing(inALine(CLOSING.read.means), inALine(RETRACTING.means))).toStrictEqual([]);

        mark(RETRACTING.label)?.click();

        // The one left to take back is their own, just made, and they are told no more of it.
        await expect.poll(missing(inALine(RETRACTING.means))).toHaveLength(1);
        expect(missing(inALine(CLOSING.read.means))()).toStrictEqual([]);
    });

    it('takes a swipe to mean the user read it one way, and nothing the other', async () => {
        const path = `PUT ${API.itemState}`;
        answering({
            [API.whatWeRead]: { items: [CANAL], next: null, timesDone: TAUGHT } satisfies WhatWeRead,
            [path]: {},
        });
        await draw(WhatWeReadPage, loadWhatWeReadPage);
        const story = document.querySelector('a[href="https://paper.example/canal"]');

        swipe(story, -200);
        swipe(story, 200);

        await expect.poll(missing(`You, Grace, and Hedy ${DID} this`)).toStrictEqual([]);
        expect(sent()).toStrictEqual([[path, { ids: CANAL.ids, state: 'read', place: 'what we read' }]]);
    });

    it('says why the user could not be said to have read one', async () => {
        answering({ [API.whatWeRead]: { items: [CANAL], next: null, timesDone: TAUGHT } satisfies WhatWeRead });

        await draw(WhatWeReadPage, loadWhatWeReadPage);
        mark(CLOSING.read.label)?.click();

        await expect.poll(missing(`Grace and Hedy ${DID} this Nothing at ${API.itemState}`)).toStrictEqual([]);
    });

    it('fetches the rest in parts, and lists what comes twice once', async () => {
        answering({ [API.whatWeRead]: { items: [CANAL], next: 50, timesDone: TAUGHT } satisfies WhatWeRead });
        await draw(WhatWeReadPage, loadWhatWeReadPage);
        expect(said()).not.toContain('A bridge closes');

        answering({ [API.whatWeRead]: { items: [CANAL, BRIDGE], next: null, timesDone: TAUGHT } satisfies WhatWeRead });
        button('More')?.click();

        await expect.poll(missing('A bridge closes')).toStrictEqual([]);
        expect(said().split('A canal reopens')).toHaveLength(2);
        expect(button('More')).toBeUndefined();
    });

    it('says so when nobody has read anything', async () => {
        answering({ [API.whatWeRead]: { items: [], next: null, timesDone: TAUGHT } satisfies WhatWeRead });

        await draw(WhatWeReadPage, loadWhatWeReadPage);

        await expect.poll(missing(`Nobody has ${DID} anything yet.`)).toStrictEqual([]);
    });
});
