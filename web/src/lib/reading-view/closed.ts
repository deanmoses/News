import { type ClosedItem, type Day, type ItemState, momentOf, type TabItem } from '@news/shared';
import { localDay } from '#lib/dates.ts';
import { CLOSING } from '#lib/wording.ts';

/** The two lists of what the user closed in a tab, in the reading view's order, with what each is called. */
export const CLOSED = [
    { state: 'read', label: CLOSING.read.section },
    { state: 'skipped', label: CLOSING.skipped.section },
] as const satisfies readonly { state: ItemState; label: string }[];

/** The closed items of one day where the user is. */
export interface ClosedDay {
    day: Day;
    items: ClosedItem[];
}

/** What the closed list shows of an item, which one in the tabs and one left out both have. */
export type Closable = Pick<TabItem, 'id' | 'ids' | 'tab' | 'link' | 'title' | 'source' | 'publishedOn' | 'readBy'>;

/** An item closed just now, as the closed list shows it before the server has answered it. */
export function justClosed(item: Closable, state: ItemState): ClosedItem {
    const { id, ids, tab, link, title, source, publishedOn, readBy } = item;
    return { id, ids, tab, link, title, source, publishedOn, readBy, state, closedAt: momentOf(new Date()) };
}

/**
 * A list of closed items: what was closed since the reading view loaded, then what the server answered, under the day
 * each was closed. Both arrive latest first and stay so. What the server answered is left out where it is out of date:
 * a cluster the first already holds, and one that `hasMoved` since, which is no longer closed or is among the first. No
 * item is listed twice, whatever the two hold.
 */
export function closedDays(
    recent: readonly ClosedItem[],
    loaded: readonly ClosedItem[],
    hasMoved: (id: string) => boolean = () => false,
): ClosedDay[] {
    const held = new Set(recent.flatMap((item) => item.ids));
    const all = new Map<string, ClosedItem>();
    for (const item of [
        ...recent,
        ...loaded.filter((each) => each.ids.every((id) => !held.has(id) && !hasMoved(id))),
    ]) {
        if (!all.has(item.id)) {
            all.set(item.id, item);
        }
    }
    return [...Map.groupBy(all.values(), (item) => localDay(item.closedAt))].map(([day, items]) => ({
        day,
        items,
    }));
}
