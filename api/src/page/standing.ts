import type { ItemState, SourceCadence } from '@news/shared';
import { KEEP, faded } from './layout';

/** What deciding where a scored item stands needs to know of it. */
export interface Stood {
    id: string;
    score: number;
    cadence: SourceCadence;
    /** When the pipeline first saw it, as an ISO timestamp. */
    seenAt: string;
    /** The story it is a version of, when it shares one with other items. */
    storyId: number | null;
    /** What the reader did with it; null when they did nothing. */
    state: ItemState | null;
    /** When they did, as an ISO timestamp; null when they did nothing. */
    closedAt: string | null;
}

/**
 * Where an item is, which the page, its sections and the search all show it by:
 * - `read` or `skipped`: the reader closed it, or closed a version of its story that was good enough for the page;
 * - `leftOut`: it scored too low to show, and was not closed itself;
 * - `page`: it is good enough and its score has not faded below the line;
 * - `agedOut`: it was good enough, and its score has.
 */
export type Standing = ItemState | 'leftOut' | 'page' | 'agedOut';

/** Where an item stands, and when it was closed if it was: for one closed with its story, when that version was. */
export interface Stand {
    is: Standing;
    closedAt: string | null;
}

/**
 * Where each of `rows` stands at `now`, by id. A story closes as one: closing any version good enough for the page
 * closes every such version, those that join it later too, as the one closed last was closed. So `rows` must hold
 * every version of a story for its items to be placed rightly. A version that scored too low stands alone.
 */
export function standings(rows: readonly Stood[], now: Date): Map<string, Stand> {
    const closed = new Map<number, { is: ItemState; closedAt: string }>();
    for (const { storyId, score, state, closedAt } of rows) {
        if (storyId === null || score < KEEP || state === null || closedAt === null) {
            continue;
        }
        const latest = closed.get(storyId);
        if (latest === undefined || closedAt > latest.closedAt) {
            closed.set(storyId, { is: state, closedAt });
        }
    }
    return new Map(
        rows.map((row): [string, Stand] => {
            if (row.state !== null) {
                return [row.id, { is: row.state, closedAt: row.closedAt }];
            }
            if (row.score < KEEP) {
                return [row.id, { is: 'leftOut', closedAt: null }];
            }
            const story = row.storyId === null ? undefined : closed.get(row.storyId);
            return [row.id, story ?? { is: faded(row, now) >= KEEP ? 'page' : 'agedOut', closedAt: null }];
        }),
    );
}
