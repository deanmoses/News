import type { ItemState, Moment, SourceCadence } from '@news/shared';
import { CUT, faded } from '../pipeline/cut';
import { LOWER_RANKED } from '../pipeline/score';

/** What deciding where a scored item stands needs to know of it. */
export interface Stood {
    id: string;
    score: number;
    /** Why it was left out, when it was. */
    category: string;
    /** Those the user follows who have read it lately, by name. */
    sharedBy: readonly string[];
    cadence: SourceCadence;
    /** When the pipeline first saw it, as an ISO timestamp. */
    seenAt: string;
    /** The cluster it is a version of, when it shares one with other items. */
    clusterId: number | null;
    /** What the user did with it; null when they did nothing. */
    state: ItemState | null;
    /** When they did, as an ISO timestamp; null when they did nothing. */
    closedAt: Moment | null;
}

/**
 * Where an item is, which the tabs, the sections under them and the search all show it by:
 * - `read` or `skipped`: the user closed it, or closed another version of its cluster;
 * - `leftOut`: it never made the cut;
 * - `madeCut`: it made the cut and its score has not faded below it, or it is shared;
 * - `agedOut`: it made the cut, and its score has.
 */
export type Standing = ItemState | 'leftOut' | 'madeCut' | 'agedOut';

/** Where an item stands, and when it was closed if it was: for one closed with its cluster, when that version was. */
export interface Stand {
    is: Standing;
    closedAt: Moment | null;
}

/**
 * Whether an item is in the reading view because someone the user follows has read it lately, whatever it scored and
 * however old it is. One left out for anything but ranking low is not: the user's dislikes win, whoever read it.
 */
export function isShared({ score, category, sharedBy }: Pick<Stood, 'score' | 'category' | 'sharedBy'>): boolean {
    return sharedBy.length > 0 && (score >= CUT || category === LOWER_RANKED);
}

/**
 * Where each of `rows` stands at `now`, by id. A cluster closes as one: closing any version closes every
 * version, whatever each scored and those that join it later too, as the one closed last was closed. So `rows` must
 * hold every version of a cluster for its items to be placed rightly.
 */
export function standings(rows: readonly Stood[], now: Date): Map<string, Stand> {
    const closed = new Map<number, { is: ItemState; closedAt: Moment }>();
    for (const { clusterId, state, closedAt } of rows) {
        if (clusterId === null || state === null || closedAt === null) {
            continue;
        }
        const latest = closed.get(clusterId);
        if (latest === undefined || closedAt > latest.closedAt) {
            closed.set(clusterId, { is: state, closedAt });
        }
    }
    return new Map(
        rows.map((row): [string, Stand] => {
            if (row.state !== null) {
                return [row.id, { is: row.state, closedAt: row.closedAt }];
            }
            const cluster = row.clusterId === null ? undefined : closed.get(row.clusterId);
            if (cluster !== undefined) {
                return [row.id, cluster];
            }
            if (isShared(row)) {
                return [row.id, { is: 'madeCut', closedAt: null }];
            }
            if (row.score < CUT) {
                return [row.id, { is: 'leftOut', closedAt: null }];
            }
            return [row.id, { is: faded(row, now) >= CUT ? 'madeCut' : 'agedOut', closedAt: null }];
        }),
    );
}
