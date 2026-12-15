import * as valibot from 'valibot';

// The two kinds of date that cross the API, each a string. They are types of their own, so that giving one where the
// other belongs does not type-check: a function that shows a day cannot be handed a moment.

/** A calendar day, as `2001-06-15`. */
export const DAY = valibot.pipe(valibot.string(), valibot.isoDate(), valibot.brand('Day'));
export type Day = valibot.InferOutput<typeof DAY>;

/** A moment in UTC, as `2001-06-15T12:34:56.789Z`. */
export const MOMENT = valibot.pipe(valibot.string(), valibot.isoTimestamp(), valibot.brand('Moment'));
export type Moment = valibot.InferOutput<typeof MOMENT>;

/** A `Date` as the moment it is. */
export function momentOf(date: Date): Moment {
    return valibot.parse(MOMENT, date.toISOString());
}

/** The calendar day of a moment, in UTC. */
export function dayOf(moment: Moment): Day {
    return valibot.parse(DAY, moment.slice(0, 10));
}
