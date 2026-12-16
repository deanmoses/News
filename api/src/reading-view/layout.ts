import type { Day, SourceKind, TabItem } from '@news/shared';
import { type Aging, CUT, faded } from '../pipeline/cut';
import { versionIds } from './versions';

// Ordering is separate from scoring: this decides which scored items can make the cut and in what order. It never
// changes a stored score; it ranks by that score as faded by age.

// To keep a mix, an item loses points for each of the items just placed in its tab on its topic or from its source.
const TOPIC_PENALTY = 5;
const TOPIC_WINDOW = 6;
const SOURCE_PENALTY = 4;
const SOURCE_WINDOW = 4;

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
    /** The story it is a version of, when it shares one with other items. */
    storyId: number | null;
}

/**
 * The items that make the cut at `now`, in the order the reading view shows them, all three tabs together. Each is
 * ranked by its score as faded by age.
 *
 * A story with several versions shows as one item per tab, led by the best-scored version there; the others are in its
 * "Also:" line, and closing it closes every version, those below the cut too.
 */
export function layOut(scored: readonly Scored[], now: Date): Omit<TabItem, 'readBy'>[] {
    const madeCut = scored
        .map((item) => ({ ...item, score: faded(item, now) }))
        .filter((item) => item.score >= CUT)
        .toSorted((first, second) => second.score - first.score || first.id.localeCompare(second.id));
    const stories = Map.groupBy(
        madeCut.filter((item) => item.storyId !== null),
        (item) => item.storyId,
    );
    const idsOf = versionIds(scored);
    const versions = new Map<string, Scored[]>();
    const absorbed = new Set<string>();
    for (const members of stories.values()) {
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
    return mixed(madeCut.filter((item) => !absorbed.has(item.id))).map((item) => {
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
                .map((member) => ({ source: member.source, link: member.link, tab: member.tab })),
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
