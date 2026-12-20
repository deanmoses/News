import { API, TAUGHT_AFTER } from '@news/shared';
import { describe, expect, it, vi } from 'vitest';
import { KINDS } from '#lib/kinds.ts';
import html from '../../app.html?raw';
import { loadReadingView } from './api.ts';

const EMPTY = {
    items: [],
    leftOut: [],
    hasClosed: { read: [], skipped: [] },
    timesDone: { read: TAUGHT_AFTER, skipped: TAUGHT_AFTER, restore: TAUGHT_AFTER, retract: TAUGHT_AFTER },
    setup: null,
    blank: null,
    isComing: false,
    trial: null,
    run: null,
};

describe(loadReadingView, () => {
    it('takes the answer app.html asked for, once, and then asks for itself', async () => {
        const fetched = vi.fn<typeof fetch>(async () => Response.json(EMPTY));
        vi.stubGlobal('fetch', fetched);
        vi.stubGlobal('window', { askedEarly: Promise.resolve(Response.json({ ...EMPTY, isComing: true })) });

        await expect(loadReadingView()).resolves.toMatchObject({ isComing: true });
        expect(fetched).not.toHaveBeenCalled();
        await expect(loadReadingView()).resolves.toMatchObject({ isComing: false });
        expect(fetched).toHaveBeenCalledExactlyOnceWith(API.readingView, expect.anything());
    });

    it('is asked for early at every address of the reading view', () => {
        const places = [...KINDS.map(({ path }) => path), '/search'].map((path) => `'${path}'`).join(', ');

        expect(html).toContain(`[${places}].includes(location.pathname)`);
        expect(html).toContain(`fetch('${API.readingView}'`);
    });
});
