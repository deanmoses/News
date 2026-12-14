const MONTH_AND_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const WITH_YEAR = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
});

/**
 * An item's date as the page shows it: "Dec 7", with the year added when it is not this year's.
 *
 * @param day a calendar date, as `2026-12-07`
 * @param thisYear the year the reader is in
 */
export function displayDate(day: string, thisYear: number): string {
    const date = new Date(`${day}T00:00:00Z`);
    return (date.getUTCFullYear() === thisYear ? MONTH_AND_DAY : WITH_YEAR).format(date);
}
