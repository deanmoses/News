import type { ClosedItem, ItemState, TabItem } from '@news/shared';
import { localDay } from '#lib/dates.ts';

/** The two lists of what the reader closed, in the reading view's order, with what each is called. */
export const CLOSED = [
    { state: 'read', label: "I've read" },
    { state: 'skipped', label: "I won't read" },
] as const satisfies readonly { state: ItemState; label: string }[];

/** The closed items of one day where the reader is. */
export interface ClosedDay {
    /** A calendar day, as `2026-12-07`. */
    day: string;
    items: ClosedItem[];
}

/** What the closed list shows of an item, which one in the tabs and one left out both have. */
export type Closable = Pick<TabItem, 'id' | 'ids' | 'link' | 'title' | 'source' | 'publishedOn'>;

/** An item closed just now, as the closed list shows it before the server has answered it. */
export function justClosed(item: Closable, state: ItemState): ClosedItem {
    const { id, ids, link, title, source, publishedOn } = item;
    return { id, ids, link, title, source, publishedOn, state, closedAt: new Date().toISOString() };
}

/**
 * A list of closed items: what was closed since the reading view loaded, then what the server answered, under the day
 * each was closed. Both arrive latest first and stay so. What the server answered is left out where it is out of date:
 * a story the first already holds, and one `reopened` since, which is no longer closed or is among the first again. No
 * item is listed twice, whatever the two hold.
 */
export function closedDays(
    recent: readonly ClosedItem[],
    loaded: readonly ClosedItem[],
    reopened: ReadonlySet<string> = new Set(),
): ClosedDay[] {
    const held = new Set([...recent.flatMap((item) => item.ids), ...reopened]);
    const all = new Map<string, ClosedItem>();
    for (const item of [...recent, ...loaded.filter((each) => each.ids.every((id) => !held.has(id)))]) {
        if (!all.has(item.id)) {
            all.set(item.id, item);
        }
    }
    return [...Map.groupBy(all.values(), (item) => localDay(new Date(item.closedAt)))].map(([day, items]) => ({
        day,
        items,
    }));
}
