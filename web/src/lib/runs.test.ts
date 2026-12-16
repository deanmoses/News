import { type Day, markOf, type Moment, type Run } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { trouble, went } from './runs.ts';

function run(changes: Partial<Run>): Run {
    return {
        id: 1,
        startedAt: '2026-12-07T13:00:00.000Z' as Moment,
        finishedAt: '2026-12-07T13:00:30.000Z' as Moment,
        startedBy: 'schedule',
        state: 'failed',
        error: null,
        newItems: 12,
        scored: 12,
        unscored: 0,
        stopped: [],
        groupingStopped: null,
        ...changes,
    };
}

describe(markOf, () => {
    it('marks a run that finished with something missing as a warning, and one that did not finish as failed', () => {
        const marks = [
            run({ state: 'good' }),
            run({ state: 'running' }),
            run({ unscored: 1 }),
            run({ error: 'the database is away' }),
        ].map(markOf);

        expect(marks).toStrictEqual(['good', 'running', 'warning', 'failed']);
    });
});

describe(went, () => {
    it('says how many stories a good run brought', () => {
        expect(went(run({ state: 'good', newItems: 1 }))).toBe('1 new story');
    });

    it('says a run is going', () => {
        expect(went(run({ state: 'running', finishedAt: null }))).toBe('Checking…');
    });

    it('names each thing that went wrong, in order', () => {
        const line = went(run({ error: 'the database is away', unscored: 3 }));

        expect(line).toBe('The check did not finish, 3 stories not scored');
    });

    it('says why when a run had items to score and scored none, and marks it as failed', () => {
        const refused = run({ scored: 0, unscored: 12, stopped: ['Anthropic answered 400: You are out of credit.'] });

        expect(went(refused)).toBe('No new stories could be scored. Anthropic answered 400: You are out of credit.');
        expect(markOf(refused)).toBe('failed');
    });

    it('blames grouping when nothing else is wrong', () => {
        expect(went(run({ groupingStopped: 'overloaded' }))).toBe('Grouping had trouble');
    });
});

describe(trouble, () => {
    const FEED = {
        source: 'Source',
        subject: 'feed',
        error: 'HTTP 403',
        since: '2026-12-03' as Day,
        hasAnswered: true,
    } as const;

    it('says since when a feed has not answered, or that it never has, and of a podcast that Apple has not', () => {
        const lines = [FEED, { ...FEED, hasAnswered: false }, { ...FEED, subject: 'apple' } as const].map(trouble);

        expect(lines).toStrictEqual([
            'No answer since Dec 3: HTTP 403',
            'Has never answered: HTTP 403',
            'No episodes from Apple Podcasts since Dec 3: HTTP 403',
        ]);
    });
});
