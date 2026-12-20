import { API, type TRIAL } from '@news/shared';
import type { InferInput } from 'valibot';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { takeArrival } from '#lib/reading-view/arriving.ts';
import { answering, button, draw, mark, missing, said, sent, visit } from '#testing/pages.ts';
import { CLOSING } from '#lib/wording.ts';
import TrialPage from './+page.svelte';
import { load as loadTrialPage } from './+page.ts';

type Trial = InferInput<typeof TRIAL>;
type Compared = NonNullable<Trial['comparison']>['movedUp'][number];

describe("a trial's own page", () => {
    const SCORING: Trial = {
        id: 3,
        state: 'scoring',
        startedAt: '2026-12-07T12:00:00.000Z',
        note: 'More canals',
        proposal: {},
        error: null,
        scored: null,
        unscored: null,
        stopped: [],
        comparison: null,
    };

    function story(id: string, fields: Partial<Compared> = {}): Compared {
        return {
            id,
            tab: 'read',
            link: `https://paper.example/${id}`,
            title: `Title of ${id}`,
            source: 'Paper',
            publishedOn: '2026-12-07',
            now: { score: 70, category: 'keep', reason: `Was ${id}` },
            trial: { score: 70, category: 'keep', reason: `About ${id}.` },
            ...fields,
        };
    }

    const READY: Trial = {
        ...SCORING,
        state: 'ready',
        scored: 46,
        unscored: 0,
        comparison: {
            madeCut: { now: 4, trial: 4 },
            nowLeftOut: [story('race', { trial: { score: 20, category: 'Regattas', reason: 'About race.' } })],
            noLongerLeftOut: [story('lock', { tab: 'watch', now: { score: 20, category: 'Weather', reason: '' } })],
            movedUp: [story('barge')],
            movedDown: [story('ferry')],
        },
    };

    const CHANCE =
        "Some of this movement is random: stories shift a bit when they're re-scored, even when your preferences don't change.";

    afterEach(() => {
        vi.useRealTimers();
    });

    async function drawn(answers: Record<string, unknown>): Promise<void> {
        visit('/trial/3', { id: '3' });
        answering(answers);
        await draw(TrialPage, loadTrialPage);
    }

    it('shows no story while the trial is scored, and becomes what it would change by itself', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        let trial = SCORING;
        await drawn({ [API.trial]: () => Response.json(trial), [API.rescore]: { items: 130, cents: 4 } });

        await expect
            .poll(
                missing(
                    'Please wait, your trial is processing…',
                    'Trial More canals',
                    'The trial is currently re-scoring your stories. It takes about 2 minutes.',
                    "Your live news won't change unless you accept the results of the trial.",
                    'Cancel trial',
                    // The strip leads home, and there is no reading view of the trial to lead to yet.
                    'Live news Trial details',
                ),
            )
            .toStrictEqual([]);
        expect(button('Accept')).toBeUndefined();

        trial = READY;
        await vi.advanceTimersByTimeAsync(5000);

        await expect.poll(missing('Now Left Out', 'Title of race', 'Accept')).toStrictEqual([]);
        expect(said()).not.toContain('re-scoring your stories');
    });

    it('lists what the trial would change, with no way to close a story and no score', async () => {
        await drawn({ [API.trial]: READY });

        await expect
            .poll(
                missing(
                    'Live news Trial news Trial details Trial More canals',
                    'Now Left Out Stories that used to be in your news but are now in Left Out. Title of race',
                    'About race. Left out as: Regattas',
                    'No Longer Left Out Stories that used to be in Left Out but are now in your news. Title of lock',
                    'Had been left out as: Weather',
                    `Most Moved Up The stories that most moved up in the rankings. ${CHANCE} Title of barge`,
                    'About barge.',
                    `Most Moved Down The stories that most moved down in the rankings. ${CHANCE} Title of ferry`,
                ),
            )
            .toStrictEqual([]);
        expect(mark(CLOSING.read.label)).toBeNull();
        expect(mark(CLOSING.skipped.label)).toBeNull();
        expect(said()).not.toMatch(/70/v);
        expect(document.querySelector('a[href="/?trial=3"]')).not.toBeNull();
        expect(document.querySelector('a[aria-current="page"]')?.textContent.trim()).toBe('Trial details');
        // Looking a trial over is not reading: no link here is recorded as an open.
        expect(document.querySelector('a[data-opens]')).toBeNull();
    });

    it('accepts the trial and goes home, where it is said to be saved', async () => {
        const ACCEPT = `POST ${API.trialAccept}`;
        await drawn({ [API.trial]: READY, [ACCEPT]: () => new Response(null, { status: 204 }) });
        await expect.poll(missing('Accept')).toStrictEqual([]);

        button('Accept')?.click();

        await expect.poll(() => vi.mocked(goto).mock.lastCall).toStrictEqual(['/']);
        expect(sent()).toStrictEqual([[ACCEPT]]);
        expect(takeArrival()).toBe('Your new preferences are saved');
    });

    it('offers both again, and says why, when the trial could not be accepted', async () => {
        const refused = { errorMessage: 'The preferences have changed' };
        await drawn({
            [API.trial]: READY,
            [`POST ${API.trialAccept}`]: () => Response.json(refused, { status: 409 }),
        });
        await expect.poll(missing('Accept')).toStrictEqual([]);

        button('Accept')?.click();

        await expect.poll(missing('The preferences have changed', 'Reject', 'Accept')).toStrictEqual([]);
        expect(goto).not.toHaveBeenCalled();
    });

    it('cancels a trial that is scoring, and goes home', async () => {
        const REJECT = `DELETE ${API.trial}`;
        await drawn({ [API.trial]: SCORING, [REJECT]: () => new Response(null, { status: 204 }) });
        await expect.poll(missing('Cancel trial')).toStrictEqual([]);

        button('Cancel trial')?.click();

        await expect.poll(() => vi.mocked(goto).mock.lastCall).toStrictEqual(['/']);
        expect(sent()).toStrictEqual([[REJECT]]);
        expect(takeArrival()).toBeNull();
    });

    it('says why a trial failed, and offers to discard it', async () => {
        await drawn({ [API.trial]: { ...SCORING, state: 'failed', error: 'The model was away' } });

        await expect
            .poll(missing('Your trial failed', 'More canals', 'The model was away', 'Discard trial'))
            .toStrictEqual([]);
        expect(button('Accept')).toBeUndefined();
    });

    it('says when the trial its address names is gone', async () => {
        await drawn({});

        await expect.poll(missing('That trial is no longer there.', 'Back home')).toStrictEqual([]);
    });
});
