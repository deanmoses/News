import { type Day, momentOf } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { dayOrToday, displayDate } from './dates.ts';

describe(displayDate, () => {
    it('shows the month and day for a date this year', () => {
        expect(displayDate('2026-12-07' as Day, 2026)).toBe('Dec 7');
    });

    it('adds the year for a date in another year', () => {
        expect(displayDate('2025-03-31' as Day, 2026)).toBe('Mar 31, 2025');
    });
});

describe(dayOrToday, () => {
    const NOW = new Date(2026, 11, 15, 14);

    it('gives the time for a moment today', () => {
        expect(dayOrToday(momentOf(new Date(2026, 11, 15, 11, 29)), NOW)).toBe('today at 11:29am');
    });

    it('gives the day alone for any other', () => {
        expect(dayOrToday(momentOf(new Date(2026, 11, 14, 23)), NOW)).toBe('Dec 14');
    });
});
