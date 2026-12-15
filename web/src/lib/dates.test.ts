import type { Day } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { displayDate } from './dates.ts';

describe(displayDate, () => {
    it('shows the month and day for a date this year', () => {
        expect(displayDate('2026-12-07' as Day, 2026)).toBe('Dec 7');
    });

    it('adds the year for a date in another year', () => {
        expect(displayDate('2025-03-31' as Day, 2026)).toBe('Mar 31, 2025');
    });
});
