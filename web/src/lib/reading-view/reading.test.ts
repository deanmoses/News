import {
    type Closed,
    type ClosedItem,
    type Day,
    type Found,
    type Moment,
    type ReadingView,
    type TabItem,
    TAUGHT_AFTER,
} from '@news/shared';
import { describe, expect, it, vi } from 'vitest';
import { LoggedOut } from './api.ts';
import { Reading, type Server } from './reading.svelte.ts';

function item(id: string, ids: string[] = [id]): TabItem {
    return {
        id,
        ids,
        tab: 'read',
        link: `https://example.com/${id}`,
        title: id,
        summary: '',
        why: '',
        source: 'Source',
        publishedOn: '2026-12-07' as Day,
        readBy: [],
        image: null,
        icon: null,
        also: [],
    };
}

function viewOf(...ids: string[]): ReadingView {
    return {
        items: ids.map((id) => item(id)),
        leftOut: [],
        hasClosed: { read: ['read'], skipped: ['read'] },
        timesDone: { read: TAUGHT_AFTER, skipped: TAUGHT_AFTER, restore: TAUGHT_AFTER, retract: TAUGHT_AFTER },
        setup: null,
        blank: null,
        isComing: false,
        trial: null,
        run: null,
    };
}

function closedItem(id: string): ClosedItem {
    const { ids, tab, link, title, source, publishedOn, readBy } = item(id);
    return {
        id,
        ids,
        tab,
        link,
        title,
        source,
        publishedOn,
        readBy,
        state: 'read',
        closedAt: '2026-12-07T12:00:00.000Z' as Moment,
    };
}

function closedList(...ids: string[]): Closed {
    return { items: ids.map((id) => closedItem(id)), next: null };
}

/** What a search answers when it finds `ids` among what made the cut and `read` among what was read. */
function found(ids: string[], read: string[] = []): Found {
    return {
        items: ids.map((id) => {
            const { tab, link, title, source, publishedOn, readBy } = item(id);
            return { id, ids: [id], tab, link, title, source, publishedOn, readBy };
        }),
        leftOut: [],
        read: read.map((id) => closedItem(id)),
        skipped: [],
        more: false,
    };
}

/** The ids a closed list shows, the latest first. */
function listed(reading: Reading, state: 'read' | 'skipped' = 'read'): string[] {
    return reading.days[state].read.flatMap((day) => idsOf(day.items));
}

/** A reading of `loaded` whose server does as `server` says, and otherwise saves everything and answers `loaded`. */
function start(loaded: ReadingView, server: Partial<Server> = {}): { reading: Reading; onloggedout: () => void } {
    const onloggedout = vi.fn<() => void>();
    const all: Server = {
        loadReadingView: async () => loaded,
        loadClosed: async () => closedList(),
        findItems: async () => found([]),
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
    it('takes a closed item out of the tabs and lists it as closed, with a note that can undo it', async () => {
        const markItems = vi.fn<Server['markItems']>().mockResolvedValue();
        const { reading } = start(viewOf('a', 'b'), { markItems });

        const isSaved = await reading.clear(item('a'), 'skipped', 'tab');

        expect(isSaved).toBe(true);
        expect(idsOf(reading.live)).toStrictEqual(['b']);
        expect(reading.closed.map((each) => [each.id, each.state])).toStrictEqual([['a', 'skipped']]);
        expect(reading.note?.message).toBe('Removed');
        expect(markItems).toHaveBeenCalledExactlyOnceWith(['a'], 'skipped', 'tab');
    });

    it('takes every version of a cluster with it', async () => {
        const cluster = ['a', 'a-video'];
        const loaded = { ...viewOf(), items: [item('a', cluster), item('a-video', cluster), item('b')] };
        const { reading } = start(loaded);

        await reading.clear(item('a', cluster), 'read', 'tab');

        expect(idsOf(reading.live)).toStrictEqual(['b']);
    });

    it('takes a left-out item out of its group, and the group with its last', async () => {
        const { id, tab, link, title, source, publishedOn, readBy } = item('low');
        const leftOut = { id, ids: [id], tab, link, title, source, publishedOn, readBy, why: '', duplicateOf: null };
        const loaded = { ...viewOf('a'), leftOut: [{ reason: 'Lower ranked', items: [leftOut] }] };
        const { reading } = start(loaded);

        await reading.clear(item('low'), 'skipped', 'tab');

        expect(reading.leftOut.read).toStrictEqual([]);
    });

    it('tells what each way of closing means until the user has closed enough that way', async () => {
        const timesDone = { read: TAUGHT_AFTER - 1, skipped: TAUGHT_AFTER - 1, restore: 0, retract: 0 };
        const { reading } = start({ ...viewOf('a'), timesDone });
        expect(reading.teaches('read')).toBe(true);

        await reading.clear(item('a'), 'read', 'tab');

        expect(reading.teaches('read')).toBe(false);
        expect(reading.teaches('skipped')).toBe(true);
    });

    it('tells what restoring means until the user has restored enough, and an undo is not one', async () => {
        const timesDone = { read: 0, skipped: 0, restore: TAUGHT_AFTER - 1, retract: 0 };
        const unmarkItems = vi.fn<Server['unmarkItems']>().mockResolvedValue();
        const { reading } = start({ ...viewOf('a', 'b'), timesDone }, { unmarkItems });

        await reading.clear(item('a'), 'skipped', 'tab');
        reading.note?.undo?.();
        await vi.waitFor(() => {
            expect(unmarkItems).toHaveBeenCalledExactlyOnceWith(['a'], 'undo');
        });

        expect(reading.teaches('restore')).toBe(true);
        expect(reading.teaches('skipped')).toBe(true);
    });

    it('has something closed from the first item closed until it is restored', async () => {
        const { reading } = start({ ...viewOf('a'), hasClosed: { read: [], skipped: [] } });
        expect([reading.hasClosed.read.read, reading.hasClosed.skipped.read]).toStrictEqual([false, false]);

        await reading.clear(item('a'), 'read', 'tab');
        expect([reading.hasClosed.read.read, reading.hasClosed.skipped.read]).toStrictEqual([true, false]);

        reading.note?.undo?.();
        await vi.waitFor(() => {
            expect([reading.hasClosed.read.read, reading.hasClosed.skipped.read]).toStrictEqual([false, false]);
        });
    });

    it('puts an item back when closing it could not be saved, and says why', async () => {
        const { reading } = start(viewOf('a', 'b'), { markItems: OFFLINE });

        const isSaved = await reading.clear(item('a'), 'read', 'tab');

        expect(isSaved).toBe(false);
        expect(idsOf(reading.live)).toStrictEqual(['a', 'b']);
        expect(reading.closed).toStrictEqual([]);
        expect(reading.note).toStrictEqual({ message: "Couldn't save that: offline", undo: null });
    });

    it('undoes a close from its note', async () => {
        const unmarkItems = vi.fn<Server['unmarkItems']>().mockResolvedValue();
        const { reading } = start(viewOf('a', 'b'), { unmarkItems });
        await reading.clear(item('a'), 'read', 'tab');

        reading.note?.undo?.();
        await vi.waitFor(() => {
            expect(unmarkItems).toHaveBeenCalledExactlyOnceWith(['a'], 'undo');
        });

        expect(idsOf(reading.live)).toStrictEqual(['a', 'b']);
        expect(reading.closed).toStrictEqual([]);
        expect(reading.note).toBeNull();
    });

    it('takes its note down after a few seconds', async () => {
        vi.useFakeTimers();
        const { reading } = start(viewOf('a'));
        await reading.clear(item('a'), 'read', 'tab');

        vi.advanceTimersByTime(6000);

        expect(reading.note).toBeNull();
        vi.useRealTimers();
    });

    it('says for a moment who else has read what the user just read', async () => {
        vi.useFakeTimers();
        const { reading } = start(viewOf('a', 'b', 'c'));
        await reading.clear({ ...item('a'), readBy: ['ada'] }, 'read', 'tab');
        expect(reading.together).toStrictEqual({ usernames: ['ada'] });

        vi.advanceTimersByTime(1500);
        await reading.clear({ ...item('b'), readBy: ['grace'] }, 'read', 'tab');
        // One that nobody else has read leaves it up for the rest of its moment.
        await reading.clear(item('c'), 'read', 'tab');
        vi.advanceTimersByTime(1500);
        expect(reading.together).toStrictEqual({ usernames: ['grace'] });

        vi.advanceTimersByTime(500);
        expect(reading.together).toBeNull();
        vi.useRealTimers();
    });

    it("says nothing of who else read what the user won't read, or what nobody else has read", async () => {
        const { reading } = start(viewOf('a', 'b'));

        await reading.clear({ ...item('a'), readBy: ['ada'] }, 'skipped', 'tab');
        await reading.clear(item('b'), 'read', 'tab');

        expect(reading.together).toBeNull();
    });

    it('stops saying who else read an item that is undone or could not be saved', async () => {
        const shared = { ...item('a'), readBy: ['ada'] };
        const { reading } = start(viewOf('a'));
        await reading.clear(shared, 'read', 'tab');
        reading.note?.undo?.();
        expect(reading.together).toBeNull();

        const { reading: offline } = start(viewOf('a'), { markItems: OFFLINE });
        await offline.clear(shared, 'read', 'tab');
        expect(offline.together).toBeNull();
    });

    it('puts back an item closed since the reading view loaded without fetching the reading view again', async () => {
        const loadReadingView = vi.fn<Server['loadReadingView']>();
        const { reading } = start(viewOf('a', 'b'), { loadReadingView });
        await reading.clear(item('a'), 'read', 'tab');

        const isRestored = await reading.restore(closedItem('a'));

        expect(isRestored).toBe(true);
        expect(idsOf(reading.live)).toStrictEqual(['a', 'b']);
        expect(reading.closed).toStrictEqual([]);
        expect(reading.note?.message).toBe('Restored');
        expect(loadReadingView).not.toHaveBeenCalled();
    });

    it('fetches the reading view again to show an item closed before it loaded', async () => {
        const loadReadingView = vi.fn<Server['loadReadingView']>().mockResolvedValue(viewOf('old', 'b'));
        const { reading } = start(viewOf('b'), { loadReadingView });

        await reading.restore(closedItem('old'));

        expect(idsOf(reading.live)).toStrictEqual(['old', 'b']);
        expect(loadReadingView).toHaveBeenCalledExactlyOnceWith();
    });

    it('shows a restore at once, before it is saved', async () => {
        const saved = Promise.withResolvers<undefined>();
        const { reading } = start(viewOf('a', 'b'), { unmarkItems: async () => saved.promise });
        await reading.clear(item('a'), 'read', 'tab');

        const restoring = reading.restore(closedItem('a'));
        const shown = { live: idsOf(reading.live), closed: listed(reading) };
        saved.resolve(undefined);
        await restoring;

        expect(shown).toStrictEqual({ live: ['a', 'b'], closed: [] });
    });

    it('closes a restored item again as it was, in its place, when the restore could not be saved', async () => {
        const { reading } = start(viewOf('a', 'b', 'c'), { unmarkItems: OFFLINE });
        await reading.clear(item('a'), 'read', 'tab');
        await reading.clear(item('b'), 'read', 'tab');
        const [, first] = reading.closed;

        await reading.restore(first ?? closedItem('a'));

        expect(listed(reading)).toStrictEqual(['b', 'a']);
    });

    it('never shows a restored item in a closed list again, while the reading view is fetched or after', async () => {
        const fetched = Promise.withResolvers<ReadingView>();
        const { reading } = start(viewOf('b'), {
            loadReadingView: async () => fetched.promise,
            loadClosed: async () => closedList('old', 'older'),
        });
        reading.openClosed('read', 'read');
        await vi.waitFor(() => {
            expect(listed(reading)).toStrictEqual(['old', 'older']);
        });

        const restoring = reading.restore(closedItem('old'));
        const during = listed(reading);
        fetched.resolve(viewOf('old', 'b'));
        await restoring;

        expect([during, listed(reading)]).toStrictEqual([['older'], ['older']]);
    });

    it('takes an item whose close is undone out of a closed list the server answered it in', async () => {
        const { reading } = start(viewOf('a', 'b'), { loadClosed: async () => closedList('a') });
        await reading.clear(item('a'), 'read', 'tab');
        reading.openClosed('read', 'read');
        await vi.waitFor(() => {
            expect(reading.lists.read.read.items).not.toBeNull();
        });

        reading.note?.undo?.();

        expect(listed(reading)).toStrictEqual([]);
        expect(idsOf(reading.live)).toStrictEqual(['a', 'b']);
    });

    it('closes an item once when it is closed twice', async () => {
        const markItems = vi.fn<Server['markItems']>().mockResolvedValue();
        const { reading } = start(viewOf('a', 'b'), { markItems });

        await Promise.all([reading.clear(item('a'), 'read', 'tab'), reading.clear(item('a'), 'read', 'tab')]);

        expect(markItems).toHaveBeenCalledExactlyOnceWith(['a'], 'read', 'tab');
        expect(listed(reading)).toStrictEqual(['a']);
    });

    it('saves in the order the user acted, so an undo never reaches the server before its close', async () => {
        const saved = Promise.withResolvers<undefined>();
        const calls: string[] = [];
        const { reading } = start(viewOf('a'), {
            markItems: async () => {
                await saved.promise;
                calls.push('mark');
            },
            unmarkItems: async () => {
                calls.push('unmark');
            },
        });

        const clearing = reading.clear(item('a'), 'read', 'tab');
        reading.note?.undo?.();
        saved.resolve(undefined);
        await clearing;
        await vi.waitFor(() => {
            expect(calls).toStrictEqual(['mark', 'unmark']);
        });
    });

    it('sends the user to log in when a save finds nobody logged in', async () => {
        const { reading, onloggedout } = start(viewOf('a'), {
            markItems: async () => {
                throw new LoggedOut('Nobody is logged in');
            },
        });

        await reading.clear(item('a'), 'read', 'tab');

        expect(onloggedout).toHaveBeenCalledExactlyOnceWith();
        expect(reading.note).toBeNull();
    });

    it('leaves an item closed when putting it back could not be saved', async () => {
        const { reading } = start(viewOf('a', 'b'), { unmarkItems: OFFLINE });
        await reading.clear(item('a'), 'read', 'tab');

        const isRestored = await reading.restore(closedItem('a'));

        expect(isRestored).toBe(false);
        expect(idsOf(reading.live)).toStrictEqual(['b']);
        expect(reading.note).toStrictEqual({ message: "Couldn't restore that: offline", undo: null });
    });

    it('closes an item again when undoing its close could not be saved', async () => {
        const { reading } = start(viewOf('a', 'b'), { unmarkItems: OFFLINE });
        await reading.clear(item('a'), 'read', 'tab');

        reading.note?.undo?.();

        expect(idsOf(reading.live)).toStrictEqual(['a', 'b']);
        await vi.waitFor(() => {
            expect(reading.note).toStrictEqual({ message: "Couldn't undo that: offline", undo: null });
        });
        expect(idsOf(reading.live)).toStrictEqual(['b']);
        expect(listed(reading)).toStrictEqual(['a']);
    });

    it('closes an item again, as it was, when a restore is undone', async () => {
        const markItems = vi.fn<Server['markItems']>().mockResolvedValue();
        const { reading } = start(viewOf('a', 'b'), { markItems });
        await reading.clear(item('a'), 'skipped', 'tab');
        await reading.restore({ ...closedItem('a'), state: 'skipped' });

        reading.note?.undo?.();
        await vi.waitFor(() => {
            expect(markItems).toHaveBeenCalledTimes(2);
        });

        expect(idsOf(reading.live)).toStrictEqual(['b']);
        expect(reading.closed.map((each) => [each.id, each.state])).toStrictEqual([['a', 'skipped']]);
        expect(markItems).toHaveBeenLastCalledWith(['a'], 'skipped', null, true);
    });

    it('says whether the list changed when the reading view is fetched again, which closing an item here is not', async () => {
        const answers = [viewOf('b'), viewOf('b', 'c')];
        const { reading } = start(viewOf('a', 'b'), { loadReadingView: async () => answers.shift() ?? null });
        await reading.clear(item('a'), 'read', 'tab');

        const changes = [await reading.refresh(), await reading.refresh()];

        expect(changes).toStrictEqual(['same', 'changed']);
        expect(idsOf(reading.live)).toStrictEqual(['b', 'c']);
    });

    it('fetches the reading view only once every save has finished, so the answer holds what was just closed', async () => {
        const saved = Promise.withResolvers<undefined>();
        const loadReadingView = vi.fn<Server['loadReadingView']>().mockResolvedValue(viewOf('b'));
        const { reading } = start(viewOf('a', 'b'), { loadReadingView, markItems: async () => saved.promise });
        const clearing = reading.clear(item('a'), 'read', 'tab');

        const refreshing = reading.refresh();
        await Promise.resolve();
        const before = loadReadingView.mock.calls.length;
        saved.resolve(undefined);
        await Promise.all([clearing, refreshing]);

        expect(before).toBe(0);
        expect(idsOf(reading.live)).toStrictEqual(['b']);
    });

    it('fetches the reading view once more when the user closed something while it was being fetched', async () => {
        const first = Promise.withResolvers<ReadingView>();
        const loadReadingView = vi
            .fn<Server['loadReadingView']>()
            .mockReturnValueOnce(first.promise)
            .mockResolvedValue(viewOf('b'));
        const { reading } = start(viewOf('a', 'b'), { loadReadingView });

        const refreshing = reading.refresh();
        await vi.waitFor(() => {
            expect(loadReadingView).toHaveBeenCalledExactlyOnceWith();
        });
        await reading.clear(item('a'), 'read', 'tab');
        first.resolve(viewOf('a', 'b'));
        await refreshing;

        expect(loadReadingView).toHaveBeenCalledTimes(2);
        expect(idsOf(reading.live)).toStrictEqual(['b']);
    });

    it('fetches the opened closed lists with the reading view, and drops an older answer that comes after', async () => {
        const more = Promise.withResolvers<Closed>();
        const loadClosed = vi
            .fn<Server['loadClosed']>()
            .mockResolvedValueOnce({ ...closedList('x'), next: 'cursor' })
            .mockReturnValueOnce(more.promise)
            .mockResolvedValue(closedList('y', 'x'));
        const { reading } = start(viewOf('a'), { loadClosed });
        reading.openClosed('read', 'read');
        await vi.waitFor(() => {
            expect(listed(reading)).toStrictEqual(['x']);
        });
        reading.moreClosed('read', 'read');

        await reading.refresh();
        more.resolve(closedList('w'));
        await Promise.resolve();

        expect(listed(reading)).toStrictEqual(['y', 'x']);
        expect(reading.lists.read.read.loading).toBe(false);
        expect(loadClosed).toHaveBeenCalledTimes(3);
    });

    it('says why a closed list could not be fetched, and fetches it when opened again', async () => {
        const loadClosed = vi.fn<Server['loadClosed']>().mockRejectedValueOnce(new Error('offline'));
        loadClosed.mockResolvedValue(closedList('x'));
        const { reading } = start(viewOf('a'), { loadClosed });

        reading.openClosed('read', 'read');
        await vi.waitFor(() => {
            expect(reading.lists.read.read.problem).toBe('offline');
        });
        reading.openClosed('read', 'read');
        await vi.waitFor(() => {
            expect(listed(reading)).toStrictEqual(['x']);
        });

        expect(reading.lists.read.read.problem).toBeNull();
    });

    it('keeps what is showing when the reading view cannot be fetched again', async () => {
        const { reading, onloggedout } = start(viewOf('a'), { loadReadingView: OFFLINE });

        const refreshed = await reading.refresh();

        expect(refreshed).toBe('failed');
        expect(idsOf(reading.live)).toStrictEqual(['a']);
        expect(onloggedout).not.toHaveBeenCalled();
    });

    it('shows the news of what the user just followed only once all of it has come', async () => {
        const loadReadingView = vi
            .fn<Server['loadReadingView']>()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce({ ...viewOf('a', 'b'), isComing: true })
            .mockResolvedValue(viewOf('a', 'b', 'c'));
        const { reading } = start({ ...viewOf('a'), isComing: true }, { loadReadingView });

        await reading.refreshOnceCome();
        await reading.refreshOnceCome();
        expect(idsOf(reading.live)).toStrictEqual(['a']);
        await reading.refreshOnceCome();

        expect(idsOf(reading.live)).toStrictEqual(['a', 'b', 'c']);
        expect(reading.view.isComing).toBe(false);
    });

    it('says so when fetching the reading view again finds nobody logged in', async () => {
        const { reading, onloggedout } = start(viewOf('a'), { loadReadingView: async () => null });

        await reading.refresh();

        expect(onloggedout).toHaveBeenCalledExactlyOnceWith();
    });
});

describe('the search', () => {
    /** A reading whose box holds `words` and has been answered. */
    async function searching(words: string, server: Partial<Server>): Promise<Reading> {
        vi.useFakeTimers();
        const { reading } = start(viewOf('a', 'b'), server);
        reading.seek(words);
        await vi.advanceTimersByTimeAsync(250);
        vi.useRealTimers();
        return reading;
    }

    it('searches once the user stops typing, and not for a single letter', async () => {
        vi.useFakeTimers();
        const findItems = vi.fn<Server['findItems']>().mockResolvedValue(found(['a']));
        const { reading } = start(viewOf('a'), { findItems });

        reading.seek('t');
        reading.seek('te');
        reading.seek('tea');
        await vi.advanceTimersByTimeAsync(250);
        vi.useRealTimers();

        expect(findItems).toHaveBeenCalledExactlyOnceWith('tea');
        expect(reading.found?.words).toBe('tea');
        expect(idsOf(reading.found?.items ?? [])).toStrictEqual(['a']);
    });

    it('takes a found item out of what was found as soon as it is closed, then searches again', async () => {
        const saved = Promise.withResolvers<undefined>();
        const findItems = vi.fn<Server['findItems']>().mockResolvedValueOnce(found(['a', 'b']));
        findItems.mockResolvedValue(found(['b'], ['a']));
        const reading = await searching('tea', { findItems, markItems: async () => saved.promise });

        const clearing = reading.clear(item('a'), 'read', 'tab');
        const during = idsOf(reading.found?.items ?? []);
        saved.resolve(undefined);
        await clearing;
        await vi.waitFor(() => {
            expect(idsOf(reading.found?.read ?? [])).toStrictEqual(['a']);
        });

        expect(during).toStrictEqual(['b']);
        expect(idsOf(reading.found?.items ?? [])).toStrictEqual(['b']);
        expect(findItems).toHaveBeenCalledTimes(2);
    });

    it('puts a found item back where it was when closing it could not be saved', async () => {
        const reading = await searching('tea', { findItems: async () => found(['a', 'b']), markItems: OFFLINE });

        await reading.clear(item('a'), 'read', 'tab');

        expect(idsOf(reading.found?.items ?? [])).toStrictEqual(['a', 'b']);
    });

    it('takes a restored item out of what was found closed at once', async () => {
        const saved = Promise.withResolvers<undefined>();
        const reading = await searching('tea', {
            findItems: async () => found([], ['a']),
            unmarkItems: async () => saved.promise,
        });

        const restoring = reading.restore(closedItem('a'));
        const during = idsOf(reading.found?.read ?? []);
        saved.resolve(undefined);
        await restoring;

        expect(during).toStrictEqual([]);
    });

    it('drops an answer the user has closed something since it was asked for', async () => {
        const first = Promise.withResolvers<Found>();
        const findItems = vi.fn<Server['findItems']>().mockReturnValueOnce(first.promise);
        findItems.mockResolvedValue(found(['b']));
        vi.useFakeTimers();
        const { reading } = start(viewOf('a', 'b'), { findItems });
        reading.seek('tea');
        await vi.advanceTimersByTimeAsync(250);
        vi.useRealTimers();

        await reading.clear(item('a'), 'read', 'tab');
        first.resolve(found(['a', 'b']));
        await vi.waitFor(() => {
            expect(reading.found).not.toBeNull();
        });

        expect(idsOf(reading.found?.items ?? [])).toStrictEqual(['b']);
    });

    it('says nothing was found only when the server found nothing', async () => {
        const reading = await searching('tea', {
            findItems: async () => found(['a']),
            markItems: async () => undefined,
        });
        const before = reading.found?.isEmpty;
        // Never answered again, so what was found stays as it was with its one item moved.
        const { promise } = Promise.withResolvers<Found>();
        const stalled = await searching('tea', {
            findItems: vi
                .fn<Server['findItems']>()
                .mockResolvedValueOnce(found(['a']))
                .mockReturnValue(promise),
        });
        await stalled.clear(item('a'), 'read', 'tab');

        expect(before).toBe(false);
        expect([stalled.found?.items, stalled.found?.isEmpty]).toStrictEqual([[], false]);
    });

    it('shows nothing found once the box is emptied', async () => {
        const reading = await searching('tea', { findItems: async () => found(['a']) });

        reading.seek('');

        expect(reading.found).toBeNull();
    });
});
