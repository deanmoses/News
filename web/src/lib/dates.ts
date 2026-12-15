import { DAY, type Day, type Moment, momentOf } from '@news/shared';
import * as valibot from 'valibot';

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
 * @param day the item's calendar day
 * @param thisYear the year the reader is in, which a test sets
 */
export function displayDate(day: Day, thisYear = new Date().getFullYear()): string {
    const date = new Date(`${day}T00:00:00Z`);
    return (date.getUTCFullYear() === thisYear ? MONTH_AND_DAY : WITH_YEAR).format(date);
}

const LONG_DAY = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const SHORT_DAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

/** A moment's day where the reader is, as the reading view's header shows it: "Sunday, December 13". */
export function longDay(moment: Moment): string {
    return LONG_DAY.format(new Date(moment));
}

/** A moment where the reader is, as the status page lists it: "Sun, Dec 13 @ 1:43pm", or "@ 5am" on the hour. */
export function dayAndTime(moment: Moment): string {
    return `${SHORT_DAY.format(new Date(moment))} @ ${timeOfDay(moment)}`;
}

/** A moment's time of day where the reader is: "1:43pm", or "5am" on the hour. */
export function timeOfDay(moment: Moment): string {
    const date = new Date(moment);
    const hours = date.getHours();
    const minutes = date.getMinutes();
    const time = `${String(hours % 12 || 12)}${minutes === 0 ? '' : `:${String(minutes).padStart(2, '0')}`}`;
    return `${time}${hours < 12 ? 'am' : 'pm'}`;
}

const ZONE = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' });

/** The short name of the time zone where the reader is, as it is at a moment: "PST" in winter, "PDT" in summer. */
export function zoneAt(moment: Moment): string {
    return ZONE.formatToParts(new Date(moment)).find(({ type }) => type === 'timeZoneName')?.value ?? '';
}

/** A moment in the past as the reader would say it: "today at 11:29am", or the day alone for any other, "Dec 7". */
export function dayOrToday(moment: Moment, now = new Date()): string {
    const day = localDay(moment);
    return day === localDay(momentOf(now)) ? `today at ${timeOfDay(moment)}` : displayDate(day, now.getFullYear());
}

/** A moment's calendar day where the reader is. */
export function localDay(moment: Moment): Day {
    const date = new Date(moment);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return valibot.parse(DAY, `${String(date.getFullYear())}-${month}-${day}`);
}
