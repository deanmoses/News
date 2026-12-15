const MONTH_AND_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const WITH_YEAR = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
});

/**
 * An item's date as the reading view shows it: "Dec 7", with the year added when it is not this year's.
 *
 * @param day a calendar date, as `2026-12-07`
 * @param thisYear the year the reader is in, which a test sets
 */
export function displayDate(day: string, thisYear = new Date().getFullYear()): string {
    const date = new Date(`${day}T00:00:00Z`);
    return (date.getUTCFullYear() === thisYear ? MONTH_AND_DAY : WITH_YEAR).format(date);
}

const LONG_DAY = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const SHORT_DAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

/** A moment's day where the reader is, as the reading view's header shows it: "Sunday, December 13". */
export function longDay(moment: Date): string {
    return LONG_DAY.format(moment);
}

/** A moment where the reader is, as the status page lists it: "Sun, Dec 13 @ 1:43pm", or "@ 5am" on the hour. */
export function dayAndTime(moment: Date): string {
    const hours = moment.getHours();
    const minutes = moment.getMinutes();
    const time = `${String(hours % 12 || 12)}${minutes === 0 ? '' : `:${String(minutes).padStart(2, '0')}`}`;
    return `${SHORT_DAY.format(moment)} @ ${time}${hours < 12 ? 'am' : 'pm'}`;
}

/** A moment's calendar day where the reader is, as `2026-12-07`. */
export function localDay(moment: Date): string {
    const month = String(moment.getMonth() + 1).padStart(2, '0');
    const day = String(moment.getDate()).padStart(2, '0');
    return `${String(moment.getFullYear())}-${month}-${day}`;
}
