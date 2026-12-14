import type { PageItem, SourceCadence, SourceKind } from '@news/shared';

// Ordering is separate from scoring: this decides which scored items can reach the page and in what order. It never
// changes a stored score; it ranks by that score as faded by age.

/** The lowest score that can ever reach the page. */
export const KEEP = 50;
/**
 * How many days an item keeps its full score, by how often its source publishes. After that it loses FADE_PER_DAY
 * points a day, and leaves the page once below KEEP: the best items stay longest.
 */
const FULL_DAYS: Record<SourceCadence, number> = { daily: 10, weekly: 21, monthly: 90 };
const FADE_PER_DAY = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The highest score there is. */
const TOP_SCORE = 100;
/** An item first seen this many days ago or more has faded off the page, even a top-scored one from the slowest source. */
const LONGEST_SHOWN_DAYS = Math.max(...Object.values(FULL_DAYS)) + Math.floor((TOP_SCORE - KEEP) / FADE_PER_DAY) + 1;

/** When an item must have been first seen, as an ISO timestamp, to have any chance of reaching the page at `now`. */
export function seenSince(now: Date): string {
    return new Date(now.getTime() - LONGEST_SHOWN_DAYS * DAY_MS).toISOString();
}
// To keep a mix, an item loses points for each of the items just placed in its tab on its topic or from its source.
const TOPIC_PENALTY = 5;
const TOPIC_WINDOW = 6;
const SOURCE_PENALTY = 4;
const SOURCE_WINDOW = 4;

/** A scored item, as the database holds it. */
export interface Scored {
    id: string;
    tab: SourceKind;
    link: string;
    title: string;
    summary: string;
    why: string;
    source: string;
    publishedOn: string;
    image: string | null;
    icon: string | null;
    score: number;
    topic: string;
    /** How often its source publishes. */
    cadence: SourceCadence;
    /** When the pipeline first saw it, as an ISO timestamp: an item's age counts from here, not from its date. */
    seenAt: string;
    /** The story it is a version of, when it shares one with other items. */
    storyId: number | null;
}

/**
 * The items that can reach the page at `now`, in the order the page shows them, all three tabs together. Each is
 * ranked by its score as faded by age.
 *
 * A story with several versions shows as one item per tab, led by the best-scored version there; the others are in its
 * "Also:" line, and removing it removes them all.
 */
export function layOut(scored: readonly Scored[], now: Date): PageItem[] {
    const kept = scored
        .map((item) => ({ ...item, score: faded(item, now) }))
        .filter((item) => item.score >= KEEP)
        .toSorted((first, second) => second.score - first.score || first.id.localeCompare(second.id));
    const stories = Map.groupBy(
        kept.filter((item) => item.storyId !== null),
        (item) => item.storyId,
    );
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
    return mixed(kept.filter((item) => !absorbed.has(item.id))).map((item) => {
        const members = versions.get(item.id) ?? [item];
        return {
            id: item.id,
            ids: members.map((member) => member.id),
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

/** `item`'s score at `now`: its own until its days at full score are over, then less by FADE_PER_DAY each day. */
export function faded(item: Pick<Scored, 'score' | 'cadence' | 'seenAt'>, now: Date): number {
    const days = Math.floor((now.getTime() - Date.parse(item.seenAt)) / DAY_MS);
    return item.score - FADE_PER_DAY * Math.max(0, days - FULL_DAYS[item.cadence]);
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
