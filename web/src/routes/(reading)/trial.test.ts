import { API, type TRIAL } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { answering, button, loaded, missing, visit } from '#testing/pages.ts';
import { EMPTY, VIEW, drawReading } from '#testing/reading-view.ts';
import { load as loadReadingView } from './+layout.ts';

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
    it("shows the trial's reading view under a bar that only leads back to the trial", async () => {
        visit('/?trial=3');
        answering({ [API.trial]: TRIED, [API.trialReadingView]: VIEW, [API.readingView]: EMPTY });

        await drawReading();

        await expect.poll(missing('Trial More canals Back to trial', 'Title of read-0.')).toStrictEqual([]);
        expect(document.querySelector('aside a')?.getAttribute('href')).toBe('/trial/3');
        expect(button('Accept')).toBeUndefined();
        expect(button('Reject')).toBeUndefined();
    });

    it("sends whoever asks for the reading view of a trial that is not scored to the trial's own page", async () => {
        visit('/?trial=3');
        answering({ [API.trial]: { ...TRIED, state: 'scoring' }, [API.trialReadingView]: VIEW });

        await expect(loaded(loadReadingView)).rejects.toMatchObject({ status: 307, location: '/trial/3' });
    });

    it.for(['scoring', 'ready'] as const)(
        "says over the user's own reading view that they have a trial that is %s, and leads to it",
        async (state) => {
            visit('/');
            answering({ [API.readingView]: { ...VIEW, trial: { id: 3, note: 'More canals', state } } });

            await drawReading();

            const stands = state === 'scoring' ? 'Scoring' : 'Ready';
            await expect.poll(missing(`Trial More canals ${stands} See trial`, 'Title of read-0.')).toStrictEqual([]);
            expect(document.querySelector('aside a')?.getAttribute('href')).toBe('/trial/3');
            expect(button('Accept')).toBeUndefined();
        },
    );

    it("notices by itself when the user's trial has been scored", async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        visit('/');
        answering({
            [API.readingView]: { ...VIEW, trial: { id: 3, note: 'More canals', state: 'scoring' } },
            [API.trial]: TRIED,
        });
        await drawReading();
        await expect.poll(missing('Trial More canals Scoring')).toStrictEqual([]);

        await vi.advanceTimersByTimeAsync(5000);

        await expect.poll(missing('Trial More canals Ready')).toStrictEqual([]);
        vi.useRealTimers();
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
