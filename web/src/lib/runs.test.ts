import { markOf, type Moment, type Run } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { went } from './runs.ts';

function run(changes: Partial<Run>): Run {
    return {
        id: 1,
        startedAt: '2026-12-07T13:00:00.000Z' as Moment,
        finishedAt: '2026-12-07T13:00:30.000Z' as Moment,
        startedBy: 'schedule',
        state: 'failed',
        error: null,
        feeds: 80,
        newItems: 12,
        scored: 12,
        unscored: 0,
        failedFeeds: [],
        stopped: [],
        groupingStopped: null,
        appleFailed: [],
        ...changes,
    };
}

const FEED = { source: 'Source', error: 'HTTP 503', lastCollected: null };

describe(markOf, () => {
    it('marks a run that finished with something missing as a warning, and one that did not finish as failed', () => {
        const marks = [
            run({ state: 'good' }),
            run({ state: 'running' }),
            run({ failedFeeds: [FEED] }),
            run({ error: 'the database is away' }),
        ].map(markOf);

        expect(marks).toStrictEqual(['good', 'running', 'warning', 'failed']);
    });
});

describe(went, () => {
    it('says a good run retrieved every feed, and how many items were new', () => {
        expect(went(run({ state: 'good', newItems: 1 }))).toBe('All feeds retrieved, 1 new item');
    });

    it('says a run is going', () => {
        expect(went(run({ state: 'running', finishedAt: null }))).toBe('Checking…');
    });

    it('names each thing that went wrong, in order', () => {
        const line = went(run({ error: 'the database is away', failedFeeds: [FEED, FEED], unscored: 3 }));

        expect(line).toBe('The check did not finish, 2 of 80 feeds failed, 3 items not scored');
    });

    it('says why when a run had items to score and scored none, and marks it as failed', () => {
        const refused = run({ scored: 0, unscored: 12, stopped: ['Anthropic answered 400: You are out of credit.'] });

        expect(went(refused)).toBe('No new items could be scored. Anthropic answered 400: You are out of credit.');
        expect(markOf(refused)).toBe('failed');
    });

    it('leaves out the number of feeds when the run did not get as far as counting them', () => {
        expect(went(run({ feeds: null, failedFeeds: [FEED] }))).toBe('1 feed failed');
    });

    it('counts the podcasts Apple Podcasts gave nothing for', () => {
        const show = { source: 'Show', error: 'HTTP 503' };
        expect(went(run({ appleFailed: [show, { ...show, source: 'Other' }] }))).toBe(
            'Apple Podcasts gave nothing for 2 podcasts',
        );
    });

    it('blames scoring when nothing else is wrong', () => {
        expect(went(run({ stopped: ['overloaded'] }))).toBe('Scoring had trouble');
        expect(went(run({ groupingStopped: 'overloaded' }))).toBe('Grouping had trouble');
    });
});
