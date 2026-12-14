import type { ClosedItem, Page, PageItem } from '@news/shared';
import { describe, expect, it, vi } from 'vitest';
import { Reading, type Server } from './reading.svelte.ts';

function item(id: string, ids: string[] = [id]): PageItem {
    return {
        id,
        ids,
        tab: 'read',
        link: `https://example.com/${id}`,
        title: id,
        summary: '',
        why: '',
        source: 'Source',
        publishedOn: '2026-12-07',
        image: null,
        icon: null,
        also: [],
    };
}

function page(...ids: string[]): Page {
    return { items: ids.map((id) => item(id)), leftOut: [], run: null };
}

function closedItem(id: string): ClosedItem {
    const { ids, link, title, source, publishedOn } = item(id);
    return { id, ids, link, title, source, publishedOn, state: 'read', closedAt: '2026-12-07T12:00:00.000Z' };
}

/** A reading of `loaded` whose server does as `server` says, and otherwise saves everything and answers `loaded`. */
function start(loaded: Page, server: Partial<Server> = {}): { reading: Reading; onloggedout: () => void } {
    const onloggedout = vi.fn<() => void>();
    const all: Server = {
        loadPage: async () => loaded,
        markItems: vi.fn<Server['markItems']>().mockResolvedValue(),
        unmarkItems: vi.fn<Server['unmarkItems']>().mockResolvedValue(),
        ...server,
    };
    return { reading: new Reading({ loaded: () => loaded, onloggedout, server: all }), onloggedout };
}

function idsOf(items: readonly { id: string }[]): string[] {
    return items.map((each) => each.id);
}

const OFFLINE = async (): Promise<never> => {
    throw new Error('offline');
};

describe(Reading, () => {
    it('takes a closed item off the page and lists it as closed, with a note that can undo it', async () => {
        const markItems = vi.fn<Server['markItems']>().mockResolvedValue();
        const { reading } = start(page('a', 'b'), { markItems });

        const isSaved = await reading.clear(item('a'), 'skipped');

        expect(isSaved).toBe(true);
        expect(idsOf(reading.live)).toStrictEqual(['b']);
        expect(reading.closed.map((each) => [each.id, each.state])).toStrictEqual([['a', 'skipped']]);
        expect(reading.note?.message).toBe('Removed');
        expect(markItems).toHaveBeenCalledExactlyOnceWith(['a'], 'skipped');
    });

    it('takes every version of a story with it', async () => {
        const story = ['a', 'a-video'];
        const loaded = { ...page(), items: [item('a', story), item('a-video', story), item('b')] };
        const { reading } = start(loaded);

        await reading.clear(item('a', story), 'read');

        expect(idsOf(reading.live)).toStrictEqual(['b']);
    });

    it('takes a left-out item out of its group, and the group with its last', async () => {
        const { id, link, title, source, publishedOn } = item('low');
        const leftOut = { id, ids: [id], link, title, source, publishedOn, why: '', duplicateOf: null };
        const loaded = { ...page('a'), leftOut: [{ reason: 'Lower ranked', items: [leftOut] }] };
        const { reading } = start(loaded);

        await reading.clear(item('low'), 'skipped');

        expect(reading.leftOut).toStrictEqual([]);
    });

    it('puts an item back when closing it could not be saved, and says why', async () => {
        const { reading } = start(page('a', 'b'), { markItems: OFFLINE });

        const isSaved = await reading.clear(item('a'), 'read');

        expect(isSaved).toBe(false);
        expect(idsOf(reading.live)).toStrictEqual(['a', 'b']);
        expect(reading.closed).toStrictEqual([]);
        expect(reading.note).toStrictEqual({ message: "Couldn't save that: offline", undo: null });
    });

    it('undoes a close from its note', async () => {
        const unmarkItems = vi.fn<Server['unmarkItems']>().mockResolvedValue();
        const { reading } = start(page('a', 'b'), { unmarkItems });
        await reading.clear(item('a'), 'read');

        reading.note?.undo?.();
        await vi.waitFor(() => {
            expect(unmarkItems).toHaveBeenCalledExactlyOnceWith(['a']);
        });

        expect(idsOf(reading.live)).toStrictEqual(['a', 'b']);
        expect(reading.closed).toStrictEqual([]);
        expect(reading.note).toBeNull();
    });

    it('takes its note down after a few seconds', async () => {
        vi.useFakeTimers();
        const { reading } = start(page('a'));
        await reading.clear(item('a'), 'read');

        vi.advanceTimersByTime(6000);

        expect(reading.note).toBeNull();
        vi.useRealTimers();
    });

    it('counts every close and restore, saved or not, so the search looks again', async () => {
        const { reading } = start(page('a', 'b'), { unmarkItems: OFFLINE });

        await reading.clear(item('a'), 'read');
        await reading.restore(closedItem('a'));

        expect(reading.writes).toBe(2);
    });

    it('puts back an item closed since the page loaded without fetching the page again', async () => {
        const loadPage = vi.fn<Server['loadPage']>();
        const { reading } = start(page('a', 'b'), { loadPage });
        await reading.clear(item('a'), 'read');

        const isRestored = await reading.restore(closedItem('a'));

        expect(isRestored).toBe(true);
        expect(idsOf(reading.live)).toStrictEqual(['a', 'b']);
        expect(reading.closed).toStrictEqual([]);
        expect(reading.note?.message).toBe('Restored');
        expect(loadPage).not.toHaveBeenCalled();
    });

    it('remembers what was reopened, by a restore or an undo, until the page is fetched again', async () => {
        const { reading } = start(page('a', 'b', 'c'), { loadPage: async () => page('a', 'b', 'c') });
        await reading.clear(item('a'), 'read');
        await reading.restore(closedItem('a'));
        await reading.clear(item('b'), 'skipped');
        reading.note?.undo?.();
        await reading.clear(item('a'), 'skipped');
        const before = [...reading.reopened];
        await reading.refresh();

        expect(before).toStrictEqual(['a', 'b']);
        expect([...reading.reopened]).toStrictEqual([]);
    });

    it('fetches the page again to show an item closed before it loaded', async () => {
        const { reading } = start(page('b'), { loadPage: async () => page('old', 'b') });

        await reading.restore(closedItem('old'));

        expect(idsOf(reading.live)).toStrictEqual(['old', 'b']);
        expect(reading.fetches).toBe(1);
    });

    it('leaves an item closed when putting it back could not be saved', async () => {
        const { reading } = start(page('a', 'b'), { unmarkItems: OFFLINE });
        await reading.clear(item('a'), 'read');

        const isRestored = await reading.restore(closedItem('a'));

        expect(isRestored).toBe(false);
        expect(idsOf(reading.live)).toStrictEqual(['b']);
        expect(reading.note).toStrictEqual({ message: "Couldn't restore that: offline", undo: null });
    });

    it('closes an item again, as it was, when a restore is undone', async () => {
        const markItems = vi.fn<Server['markItems']>().mockResolvedValue();
        const { reading } = start(page('a', 'b'), { markItems });
        await reading.clear(item('a'), 'skipped');
        await reading.restore({ ...closedItem('a'), state: 'skipped' });

        reading.note?.undo?.();
        await vi.waitFor(() => {
            expect(markItems).toHaveBeenCalledTimes(2);
        });

        expect(idsOf(reading.live)).toStrictEqual(['b']);
        expect(reading.closed.map((each) => [each.id, each.state])).toStrictEqual([['a', 'skipped']]);
        expect(markItems).toHaveBeenLastCalledWith(['a'], 'skipped');
    });

    it('answers whether the list changed when the page is fetched again, and keeps what was just closed', async () => {
        const answers = [page('a', 'b'), page('a', 'b', 'c')];
        const { reading } = start(page('a', 'b'), { loadPage: async () => answers.shift() ?? null });
        await reading.clear(item('a'), 'read');

        const changes = [await reading.refresh(), await reading.refresh()];

        expect(changes).toStrictEqual([false, true]);
        expect(idsOf(reading.live)).toStrictEqual(['b', 'c']);
    });

    it('keeps what is showing when the page cannot be fetched again', async () => {
        const { reading, onloggedout } = start(page('a'), { loadPage: OFFLINE });

        const isChanged = await reading.refresh();

        expect(isChanged).toBe(false);
        expect(idsOf(reading.live)).toStrictEqual(['a']);
        expect(onloggedout).not.toHaveBeenCalled();
    });

    it('says so when fetching the page again finds nobody logged in', async () => {
        const { reading, onloggedout } = start(page('a'), { loadPage: async () => null });

        await reading.refresh();

        expect(onloggedout).toHaveBeenCalledExactlyOnceWith();
    });
});
