import type { ClosedItem, Day, Moment } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { Acts } from './acts.svelte.ts';

function closed(id: string, ids: string[] = [id]): ClosedItem {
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
        closedAt: '2026-12-07T12:00:00.000Z' as Moment,
    };
}

describe(Acts, () => {
    it('goes by the last thing done to an item', () => {
        const acts = new Acts();
        acts.add(['a', 'z'], [closed('a', ['a', 'z'])]);
        acts.add(['b'], [closed('b')]);
        acts.add(['a', 'z'], null);

        expect(['a', 'z', 'b'].map((id) => acts.isClosed(id, 0))).toStrictEqual([false, false, true]);
        expect(acts.closed(0).map(({ id }) => id)).toStrictEqual(['b']);
        expect(acts.hasMoved('z', 0)).toBe(true);
    });

    it('lays over an answer only what was done since it was asked for', () => {
        const acts = new Acts();
        acts.add(['a'], [closed('a')]);
        const asOf = acts.latest;
        acts.add(['b'], [closed('b')]);

        expect(['a', 'b'].map((id) => acts.hasMoved(id, asOf))).toStrictEqual([false, true]);
        expect(acts.closed(asOf).map(({ id }) => id)).toStrictEqual(['b']);
        expect(acts.closed(0).map(({ id }) => id)).toStrictEqual(['b', 'a']);
    });

    it('puts an item back where it was when an act is dropped, whatever was done before or after', () => {
        const acts = new Acts();
        const first = acts.add(['a'], [closed('a')]);
        const second = acts.add(['a'], null);

        acts.drop(second);

        expect(acts.isClosed('a', 0)).toBe(true);

        acts.add(['a'], null);
        acts.drop(first);

        expect(acts.isClosed('a', 0)).toBe(false);
    });
});
