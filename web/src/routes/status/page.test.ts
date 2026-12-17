import { API, type RUNS } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it } from 'vitest';
import { refreshAll } from '$app/navigation';
import { answering, button, draw, missing, said, sent } from '#testing/pages.ts';
import StatusPage from './+page.svelte';
import { load as loadStatusPage } from './+page.ts';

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

    it('starts a check, and reads the list again', async () => {
        const { promise, resolve } = Promise.withResolvers<Response>();
        answering({
            [API.runs]: { troubles: [], runs: [RUN], missed: null, next: null },
            [`POST ${API.runs}`]: async () => promise,
        });
        await draw(StatusPage, loadStatusPage);

        button('Check now')?.click();

        await expect.poll(() => button('Checking…')?.disabled).toBe(true);
        expect(refreshAll).not.toHaveBeenCalled();

        resolve(Response.json({}, { status: 202 }));

        await expect.poll(() => button('Check now')?.disabled).toBe(false);
        expect(refreshAll).toHaveBeenCalledExactlyOnceWith();
        expect(sent()).toStrictEqual([[`POST ${API.runs}`]]);
    });

    it('says why a check could not be started', async () => {
        const refused = { errorMessage: 'A check is going already' };
        answering({
            [API.runs]: { troubles: [], runs: [RUN], missed: null, next: null },
            [`POST ${API.runs}`]: () => Response.json(refused, { status: 409 }),
        });
        await draw(StatusPage, loadStatusPage);

        button('Check now')?.click();

        await expect.poll(missing('A check is going already', 'Check now')).toStrictEqual([]);
    });
});
