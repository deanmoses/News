import type { Day, SourceKind, TabItem } from '@news/shared';
import { type Aging, CUT, faded } from '../pipeline/cut';
import { isShared } from './standing';
import { versionIds } from './clusters';

// Ordering is separate from scoring: this decides which scored items can make the cut and in what order. It never
// changes a stored score; it ranks by that score as faded by age.

// To keep a mix, an item loses points for each of the items just placed in its tab on its topic or from its source.
const TOPIC_PENALTY = 5;
const TOPIC_WINDOW = 6;
const SOURCE_PENALTY = 4;
const SOURCE_WINDOW = 4;

/**
 * One place in this many of a tab, the second and every third after it, goes to what someone the user follows has read
 * lately, while there is any. So it is always near the top and never takes it over, however much they read and however
 * many the user follows.
 */
const SHARED_EVERY = 3;
const SHARED_FROM = 1;

/** A scored item, as the database holds it. */
export interface Scored extends Aging {
    id: string;
    tab: SourceKind;
    link: string;
    title: string;
    summary: string;
    why: string;
    source: string;
    publishedOn: Day;
    image: string | null;
    icon: string | null;
    topic: string;
    /** The cluster it is a version of, when it shares one with other items. */
    clusterId: number | null;
    category: string;
    /** Those the user follows who have read it lately, by name. */
    sharedBy: readonly string[];
    /**
     * Whether the user closed it before their latest check. What they close holds its place until the next one, so that
     * the rest stay where they are; after that it would leave gaps that what is shared fills.
     */
    isGone: boolean;
}

/**
 * The items that make the cut at `now` or are shared, in the order the reading view shows them, all three tabs together,
 * without those that are gone. Each is ranked by its score as faded by age, and what is shared is given places.
 *
 * A cluster with several versions shows as one item per tab, led by the best-scored version there; the others are in its
 * "Also:" line, and closing it closes every version, those below the cut too.
 */
export function layOut(scored: readonly Scored[], now: Date): Omit<TabItem, 'readBy'>[] {
    const madeCut = scored
        .map((item) => ({ ...item, score: faded(item, now), isShared: isShared(item) }))
        .filter((item) => item.score >= CUT || item.isShared)
        .toSorted((first, second) => second.score - first.score || first.id.localeCompare(second.id));
    const clusters = Map.groupBy(
        madeCut.filter((item) => item.clusterId !== null),
        (item) => item.clusterId,
    );
    const idsOf = versionIds(scored);
    const versions = new Map<string, Scored[]>();
    const absorbed = new Set<string>();
    for (const members of clusters.values()) {
        if (members.length < 2) {
            continue;
        }
        const leaders = new Set<string>();
        const led = new Set<SourceKind>();
        // Best-scored first, so the first seen in each tab leads there.
        for (const member of members) {
            if (led.has(member.tab)) {
                absorbed.add(member.id);
            } else {
                led.add(member.tab);
                leaders.add(member.id);
                versions.set(member.id, members);
            }
        }
    }
    const leading = madeCut.filter((item) => !absorbed.has(item.id));
    const ranked = mixed(leading.filter((item) => item.score >= CUT));
    const shared = leading.filter((item) => item.isShared && !item.isGone);
    return woven(
        ranked.filter((item) => !item.isGone),
        shared,
    ).map((item) => {
        const members = versions.get(item.id) ?? [item];
        return {
            id: item.id,
            ids: idsOf(item),
            tab: item.tab,
            link: item.link,
            title: item.title,
            summary: item.summary,
            why: item.why,
            source: item.source,
            publishedOn: item.publishedOn,
            image: item.image,
            icon: item.icon,
            also: members
                .filter((member) => member !== item)
                .map((member) => ({ id: member.id, source: member.source, link: member.link, tab: member.tab })),
        };
    });
}

/**
 * `ranked`, best first, reordered so one subject or one source cannot fill a stretch of a tab: each place goes to the
 * item with the best score once it has lost points for what was just placed in its own tab.
 */
function mixed(ranked: readonly Scored[]): Scored[] {
    const pool = [...ranked];
    const placed: Record<SourceKind, Scored[]> = { read: [], watch: [], listen: [] };
    const order: Scored[] = [];
    const cost = (item: Scored): number => {
        const before = placed[item.tab];
        const topics = before.slice(-TOPIC_WINDOW).filter((other) => other.topic === item.topic).length;
        const sources = before.slice(-SOURCE_WINDOW).filter((other) => other.source === item.source).length;
        return TOPIC_PENALTY * topics + SOURCE_PENALTY * sources;
    };
    while (pool.length > 0) {
        let best = 0;
        let bestValue = -Infinity;
        for (const [index, item] of pool.entries()) {
            const value = item.score - cost(item);
            // Strictly better only, so a tie goes to the better-scored item, which comes first.
            if (value > bestValue) {
                best = index;
                bestValue = value;
            }
        }
        const [next] = pool.splice(best, 1);
        if (next !== undefined) {
            placed[next.tab].push(next);
            order.push(next);
        }
    }
    return order;
}

/**
 * `shared` in the order it is given places: what several have read first, then what each alone has read, by turns, so
 * that nobody crowds out the rest. Within that it is mixed as everything else is.
 */
function byTurns(shared: readonly Scored[]): Scored[] {
    const ranked = mixed(shared);
    const each = [
        ...Map.groupBy(
            ranked.filter(({ sharedBy }) => sharedBy.length === 1),
            ({ sharedBy }) => sharedBy[0],
        ).values(),
    ];
    const turns = Array.from({ length: Math.max(0, ...each.map((items) => items.length)) }, (_unused, turn) =>
        each.flatMap((items) => items.slice(turn, turn + 1)),
    );
    return [...ranked.filter(({ sharedBy }) => sharedBy.length > 1), ...turns.flat()];
}

/**
 * `ranked` in its order, with every third place of a tab given to the next of `shared` there. One in both is where it
 * comes first. What is shared and left over when `ranked` runs out is at the end.
 */
function woven(ranked: readonly Scored[], shared: readonly Scored[]): Scored[] {
    const inTab = (tab: SourceKind): Scored[] => byTurns(shared.filter((item) => item.tab === tab));
    const waiting: Record<SourceKind, Scored[]> = {
        read: inTab('read'),
        watch: inTab('watch'),
        listen: inTab('listen'),
    };
    const placed: Record<SourceKind, number> = { read: 0, watch: 0, listen: 0 };
    const order = new Map<string, Scored>();
    const place = (item: Scored): void => {
        if (order.has(item.id)) {
            return;
        }
        order.set(item.id, item);
        placed[item.tab] += 1;
    };
    for (const item of ranked) {
        if (order.has(item.id)) {
            continue;
        }
        if (placed[item.tab] % SHARED_EVERY === SHARED_FROM) {
            const next = waiting[item.tab].find(({ id }) => !order.has(id));
            if (next !== undefined) {
                place(next);
            }
        }
        place(item);
    }
    for (const item of Object.values(waiting).flat()) {
        place(item);
    }
    return [...order.values()];
}
