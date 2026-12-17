import { API, type TRIAL } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { answering, button, missing, said, sent, visit } from '#testing/pages.ts';
import { EMPTY, VIEW, drawReading } from '#testing/reading-view.ts';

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
    const ACCEPT = `POST ${API.trialAccept}`;
    const REJECT = `DELETE ${API.trial}`;

    /** Draws the trial's reading view, which differs from the one there is, with `decisions` answering what is pressed. */
    async function tried(decisions: Record<string, () => Response | Promise<Response>>): Promise<void> {
        visit('/?trial=3');
        answering({ [API.trial]: TRIED, [API.trialReadingView]: VIEW, [API.readingView]: EMPTY, ...decisions });
        await drawReading();
        await expect.poll(missing('Trial More canals', 'Accept', 'Title of read-0.')).toStrictEqual([]);
    }

    it('says it is saving the moment the trial is accepted, and then that it has', async () => {
        const { promise, resolve } = Promise.withResolvers<Response>();
        await tried({ [ACCEPT]: async () => promise });

        button('Accept')?.click();

        await expect.poll(missing('Saving your new preferences…')).toStrictEqual([]);
        expect(button('Accept')).toBeUndefined();

        resolve(new Response(null, { status: 204 }));

        await expect.poll(missing('Your new preferences are saved')).toStrictEqual([]);
        await expect.poll(() => document.querySelector('aside')).toBeNull();
        expect(sent()).toStrictEqual([[ACCEPT]]);
        expect(goto).toHaveBeenLastCalledWith('/', expect.objectContaining({ replace: true }));
    });

    it('offers both again, and says why, when the trial could not be accepted', async () => {
        const refused = { errorMessage: 'The preferences have changed' };
        await tried({ [ACCEPT]: () => Response.json(refused, { status: 409 }) });

        button('Accept')?.click();

        await expect.poll(missing('The preferences have changed', 'Reject', 'Accept')).toStrictEqual([]);
        expect(said()).toContain('Title of read-0.');
    });

    it('goes back to the reading view as it is when the trial is rejected', async () => {
        await tried({ [REJECT]: () => new Response(null, { status: 204 }) });

        button('Reject')?.click();

        await expect.poll(missing("That's everything.")).toStrictEqual([]);
        await expect.poll(() => document.querySelector('aside')).toBeNull();
        expect(said()).not.toContain('Title of read-0.');
        expect(sent()).toStrictEqual([[REJECT]]);
    });

    it('loads the page afresh when the trial is rejected and the reading view as it is cannot be fetched', async () => {
        const assign = vi.spyOn(location, 'assign').mockReturnValue();
        visit('/?trial=3');
        answering({
            [API.trial]: TRIED,
            [REJECT]: () => new Response(null, { status: 204 }),
            [API.trialReadingView]: VIEW,
        });
        await drawReading();

        button('Reject')?.click();

        await expect.poll(() => assign.mock.calls).toStrictEqual([['/']]);
    });

    it('says when the trial its address names is gone', async () => {
        visit('/?trial=3');
        answering({ [API.readingView]: VIEW });

        await drawReading();

        await expect.poll(missing('That trial is no longer there.', 'Title of read-0.')).toStrictEqual([]);

        button('Close')?.click();

        await expect.poll(() => document.querySelector('aside')).toBeNull();
        expect(goto).toHaveBeenLastCalledWith('/', expect.objectContaining({ replace: true }));
    });
});
