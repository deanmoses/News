import { describe, expect, it } from 'vitest';
import { lastDue } from '../../src/pipeline/schedule';

describe(lastDue, () => {
    it.each([
        { cron: '0 13 * * *', now: '2001-06-15T13:00:00Z', due: '2001-06-15T13:00:00.000Z' },
        { cron: '0 13 * * *', now: '2001-06-15T12:59:59Z', due: '2001-06-14T13:00:00.000Z' },
        { cron: '30 5 * * *', now: '2001-07-01T00:10:00Z', due: '2001-06-30T05:30:00.000Z' },
    ])('says $cron was last due at $due when it is $now', ({ cron, now, due }) => {
        expect(lastDue(cron, new Date(now))?.toISOString()).toBe(due);
    });

    it.each(['', '0 13 * * 1', '*/5 * * * *', '0 13,14 * * *'])('does not guess at "%s"', (cron) => {
        expect(lastDue(cron, new Date('2001-06-15T13:00:00Z'))).toBeNull();
    });
});
