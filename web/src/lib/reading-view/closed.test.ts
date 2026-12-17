import { type ClosedItem, type Day, momentOf } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { closedDays } from './closed.ts';

/** An item closed at `hour` on December `day`, where the tests run. */
function closed(id: string, day: number, hour: number, ids: string[] = [id]): ClosedItem {
    return {
        id,
        ids,
        tab: 'read',
        link: `https://example.com/${id}`,
        title: id,
        source: 'Source',
        publishedOn: '2026-12-07' as Day,
        readBy: [],
        state: 'read',
        closedAt: momentOf(new Date(2026, 11, day, hour)),
    };
}

describe(closedDays, () => {
    it("puts each item under the day it was closed where the user is, keeping the list's order", () => {
        const days = closedDays([], [closed('a', 10, 23), closed('b', 10, 0), closed('c', 9, 23)]);

        expect(days.map(({ day, items }) => [day, items.map(({ id }) => id)])).toStrictEqual([
            ['2026-12-10', ['a', 'b']],
            ['2026-12-09', ['c']],
        ]);
    });

    it('lists what was just closed first, and not again when the server answers the same cluster', () => {
        const days = closedDays([closed('a', 10, 9, ['a', 'z'])], [closed('z', 10, 9, ['a', 'z']), closed('b', 10, 8)]);

        expect(days.flatMap(({ items }) => items.map(({ id }) => id))).toStrictEqual(['a', 'b']);
    });

    it('leaves out what the server answered of a cluster reopened since, in whichever list it was', () => {
        const days = closedDays([], [closed('a', 10, 9, ['a', 'z']), closed('b', 10, 8)], (id) => id === 'z');

        expect(days.flatMap(({ items }) => items.map(({ id }) => id))).toStrictEqual(['b']);
    });

    it('lists no item twice', () => {
        const days = closedDays([closed('a', 10, 9), closed('a', 10, 9)], [closed('b', 10, 8), closed('b', 10, 8)]);

        expect(days.flatMap(({ items }) => items.map(({ id }) => id))).toStrictEqual(['a', 'b']);
    });

    it('is empty when nothing has been closed', () => {
        expect(closedDays([], [])).toStrictEqual([]);
    });
});
