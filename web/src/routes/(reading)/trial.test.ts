import { API, type TRIAL } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { CLOSING } from '#lib/wording.ts';
import { answering, button, loaded, mark, missing, said, visit } from '#testing/pages.ts';
import { EMPTY, VIEW, drawReading } from '#testing/reading-view.ts';
import { load as loadReadingView } from './+layout.ts';

describe('under a trial', () => {
    /** Where the strip's tabs lead, in their order. */
    function hrefs(): (string | null)[] {
        return [...document.querySelectorAll('nav[aria-label="Trial"] a')].map((link) => link.getAttribute('href'));
    }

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
    it("shows the trial's reading view under tabs that say so, switches to the live one and leads to the trial", async () => {
        visit('/?trial=3');
        answering({ [API.trial]: TRIED, [API.trialReadingView]: VIEW, [API.readingView]: EMPTY });

        await drawReading();

        await expect
            .poll(missing('Live news Trial news Trial details', 'Trial More canals', 'Title of read-0.'))
            .toStrictEqual([]);
        expect(document.querySelector('nav[aria-label="Trial"] a[aria-current="page"]')?.textContent.trim()).toBe(
            'Trial news',
        );
        expect(hrefs()).toStrictEqual(['/', '/?trial=3', '/trial/3']);
        expect(button('Accept')).toBeUndefined();
        // It is for looking at: a story closed here would be closed for good.
        expect(mark(CLOSING.read.label)).toBeNull();
        expect(mark(CLOSING.skipped.label)).toBeNull();
    });

    it("sends whoever asks for the reading view of a trial that is not scored to the trial's own page", async () => {
        visit('/?trial=3');
        answering({ [API.trial]: { ...TRIED, state: 'scoring' }, [API.trialReadingView]: VIEW });

        await expect(loaded(loadReadingView)).rejects.toMatchObject({ status: 307, location: '/trial/3' });
    });

    it("switches from the user's own reading view to a ready trial's, and says nothing of what it tries", async () => {
        visit('/videos');
        answering({ [API.readingView]: { ...VIEW, trial: { id: 3, note: 'More canals', state: 'ready' } } });

        await drawReading();

        await expect
            .poll(missing("Live news Trial news Trial details There's a trial in progress", 'Title of read-0.'))
            .toStrictEqual([]);
        expect(document.querySelector('nav[aria-label="Trial"] a[aria-current="page"]')?.textContent.trim()).toBe(
            'Live news',
        );
        // Each side is the tab the user is in.
        expect(hrefs()).toStrictEqual(['/videos', '/videos?trial=3', '/trial/3']);
        expect(said()).not.toContain('More canals');
        expect(mark(CLOSING.read.label)).not.toBeNull();
    });

    it("says over the user's own reading view that their trial is scoring, and notices by itself when it is ready", async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        visit('/');
        answering({
            [API.readingView]: { ...VIEW, trial: { id: 3, note: 'More canals', state: 'scoring' } },
            [API.trial]: TRIED,
        });
        await drawReading();
        await expect.poll(missing('Live news Trial details Your trial is scoring')).toStrictEqual([]);
        expect(hrefs()).toStrictEqual(['/', '/trial/3']);
        expect(said()).not.toContain('More canals');

        await vi.advanceTimersByTimeAsync(5000);

        await expect.poll(missing('Live news Trial news Trial details')).toStrictEqual([]);
        vi.useRealTimers();
    });

    it('says when the trial its address names is gone', async () => {
        visit('/?trial=3');
        answering({ [API.readingView]: VIEW });

        await drawReading();

        await expect.poll(missing('That trial is no longer there.', 'Title of read-0.')).toStrictEqual([]);

        button('Close')?.click();

        await expect.poll(() => document.querySelector('.strip')).toBeNull();
        expect(goto).toHaveBeenLastCalledWith('/', expect.objectContaining({ replace: true }));
    });
});
