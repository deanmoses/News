import { type Moment, momentOf, type SourceCadence } from '@news/shared';

// What a score means: how high makes the cut, and how it fades with age. The pipeline goes by it to choose what to score,
// group and find pictures for, and the reading view to choose what to show. No stored score is ever changed by it.

/** The cut: an item makes it with this score or more, once faded by age, and is left out with less. */
export const CUT = 50;
/**
 * How many days an item keeps its full score, by how often its source publishes. After that it loses FADE_PER_DAY
 * points a day, and drops below the cut in the end: the best items stay longest.
 */
const FULL_DAYS: Record<SourceCadence, number> = { daily: 10, weekly: 21, monthly: 90 };
const FADE_PER_DAY = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The highest score there is. */
const TOP_SCORE = 100;
/** After this many days of losing points, even a top-scored item has faded below the cut. */
const FADING_DAYS = Math.floor((TOP_SCORE - CUT) / FADE_PER_DAY) + 1;

/**
 * When an item must have been first seen, to have any chance of making the cut at `now`: one from a source of this
 * cadence, or from the slowest source there is without it.
 */
export function seenSince(now: Date, cadence?: SourceCadence): Moment {
    const full = cadence === undefined ? Math.max(...Object.values(FULL_DAYS)) : FULL_DAYS[cadence];
    return momentOf(new Date(now.getTime() - (full + FADING_DAYS) * DAY_MS));
}

/** What fading an item's score needs to know of it. */
export interface Aging {
    score: number;
    /** How often its source publishes. */
    cadence: SourceCadence;
    /** When the pipeline first saw it, as an ISO timestamp: an item's age counts from here, not from its date. */
    seenAt: string;
}

/** `item`'s score at `now`: its own until its days at full score are over, then less by FADE_PER_DAY each day. */
export function faded(item: Aging, now: Date): number {
    const days = Math.floor((now.getTime() - Date.parse(item.seenAt)) / DAY_MS);
    return item.score - FADE_PER_DAY * Math.max(0, days - FULL_DAYS[item.cadence]);
}
