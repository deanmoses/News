import type {
    Closed,
    ClosedItem,
    Found,
    FoundItem,
    ItemState,
    LeftOut,
    ReadingView,
    SourceKind,
    TabItem,
} from '@news/shared';
import { SvelteSet } from 'svelte/reactivity';
import { errorText } from '#lib/http.ts';
import { KINDS } from '#lib/kinds.ts';
import { LoggedOut, findItems, loadClosed, loadReadingView, markItems, unmarkItems } from './api.ts';
import { CLOSED, type Closable, type ClosedDay, closedDays, justClosed } from './closed.ts';
import { type Section, sections } from './sections.ts';

/** How long a note shows. */
const NOTE_MS = 6000;
/** How long the reader has to stop typing before the search runs. */
const PAUSE_MS = 250;
/** The fewest characters the server will search for. */
const QUERY_MIN = 2;

/**
 * The requests this makes of the server, so that a test can stand in for it and a trial can answer for the reading
 * view.
 */
export const SERVER = { loadReadingView, loadClosed, findItems, markItems, unmarkItems };

/** The requests this makes. */
export type Server = typeof SERVER;

/** What the toast says, with what its Undo does; null for a note with nothing to undo. */
export interface Note {
    message: string;
    undo: (() => void) | null;
}

/** One of the two lists of what the reader closed, as the server answered it. */
export interface ClosedList {
    /** The items fetched so far, the latest first; null until the list is first opened. */
    items: ClosedItem[] | null;
    /** What to ask for to get the items closed before those; null when there are none. */
    next: string | null;
    loading: boolean;
    /** Why it could not be fetched; null when it could. */
    problem: string | null;
}

/** What a search found and the reader has not since moved, in the reading view's sections. */
export interface Search {
    /** The words it was for. */
    words: string;
    items: FoundItem[];
    leftOut: LeftOut[];
    read: ClosedItem[];
    skipped: ClosedItem[];
    /** Whether a section had more than it holds. */
    more: boolean;
    /** Whether the server found nothing at all. */
    isEmpty: boolean;
}

export interface ReadingOptions {
    /** The reading view as the route loaded it. */
    loaded: () => ReadingView;
    /** Called when the server answers that nobody is logged in. */
    onloggedout: () => void;
    server?: Server;
}

function emptyList(): ClosedList {
    return { items: null, next: null, loading: false, problem: null };
}

/**
 * Everything the reader has in front of them and does to it: the reading view, the two lists of what they closed and
 * what a search found, with closing an item, undoing that and restoring a closed one. It alone holds what the server
 * answered, and every list is that with what the reader has done since laid over it. So an item closed or restored
 * anywhere moves at once everywhere, and is then saved; one that could not be saved is put back, with a note saying
 * why.
 *
 * Saves reach the server in the order they were made. Nothing the server answers replaces what is showing unless it was
 * asked for after every save had finished, so an answer never undoes what the reader has just done.
 */
export class Reading {
    /**
     * The items closed since the reading view was last fetched in full, as the closed lists show them, the latest
     * first.
     */
    closed = $state.raw<ClosedItem[]>([]);
    /** The two closed lists as the server answered them. */
    readonly lists = $state<Record<ItemState, ClosedList>>({ read: emptyList(), skipped: emptyList() });
    /** What is in the search box. */
    query = $state('');
    /** Why the latest search failed; null when it did not. */
    searchProblem = $state<string | null>(null);
    /** The note showing now. */
    note = $state<Note | null>(null);

    readonly #loaded: () => ReadingView;
    readonly #onloggedout: () => void;
    readonly #server: Server;
    /** The reading view as fetched again on coming back to it, which replaces what it loaded with. */
    #fresh = $state.raw<ReadingView | null>(null);
    /** What the latest search found, with the words it was for; null while the box holds too little to search. */
    #found = $state.raw<(Found & { words: string }) | null>(null);
    /** The items closed since the reading view was last fetched in full, by id. */
    readonly #gone = new SvelteSet<string>();
    /**
     * The items restored, or closed and then undone, since the closed lists were last fetched: a list the server
     * answered before then may still hold them, and must not show them.
     */
    readonly #reopened = new SvelteSet<string>();
    /** The items closed or restored since the search last answered: what it found of them is no longer where it was. */
    readonly #moved = new SvelteSet<string>();

    /** The saves still to finish, one after another. It never rejects. */
    #saves: Promise<unknown> = Promise.resolve();
    /** How many times the reader has closed or restored something. */
    #acts = 0;
    /** How many times the reading view has been asked for again. */
    #asks = 0;
    /** The fetch of the reading view going on now, which every caller waits on. */
    #reloading: Promise<boolean> | null = null;
    /** Whether that fetch is to bring the closed lists with it and start afresh. */
    #reloadsAll = false;
    /** How many fetches each closed list has begun, so that an answer overtaken by a later one is dropped. */
    readonly #listTurns: Record<ItemState, number> = { read: 0, skipped: 0 };
    /** The same for the search. */
    #searches = 0;
    #searchTimer: ReturnType<typeof setTimeout> | undefined;
    #noteTimer: ReturnType<typeof setTimeout> | undefined;

    /** The reading view's items still to be read, best first. */
    readonly live: TabItem[] = $derived(this.view.items.filter((item) => item.ids.every((id) => !this.#gone.has(id))));
    /** What each tab shows of them. */
    readonly shown: Record<TabItem['tab'], Section> = $derived(sections(this.live));
    /** The tabs with anything in them, in their order. */
    readonly kinds: SourceKind[] = $derived(
        KINDS.map(({ kind }) => kind).filter((kind) => this.live.some((item) => item.tab === kind)),
    );
    /** What was left out or aged out and is not closed, without the reasons that have nothing left under them. */
    readonly leftOut: LeftOut[] = $derived(
        this.view.leftOut
            .map((group) => ({ ...group, items: group.items.filter((item) => !this.#gone.has(item.id)) }))
            .filter((group) => group.items.length > 0),
    );
    /** Each closed list as it shows: what was just closed, then what the server answered, under the day of each. */
    readonly days: Record<ItemState, ClosedDay[]> = $derived({
        read: this.#daysOf('read'),
        skipped: this.#daysOf('skipped'),
    });
    /** What the search found, without what the reader has moved since; null when there is nothing to show for it. */
    readonly found: Search | null = $derived.by(() => {
        const found = this.#found;
        if (found === null) {
            return null;
        }
        const stays = (item: { ids: readonly string[] }): boolean => item.ids.every((id) => !this.#moved.has(id));
        return {
            words: found.words,
            items: found.items.filter(stays),
            leftOut: found.leftOut
                .map((group) => ({ ...group, items: group.items.filter(stays) }))
                .filter((group) => group.items.length > 0),
            read: found.read.filter(stays),
            skipped: found.skipped.filter(stays),
            more: found.more,
            isEmpty: [found.items, found.leftOut, found.read, found.skipped].every((section) => section.length === 0),
        };
    });

    constructor({ loaded, onloggedout, server = SERVER }: ReadingOptions) {
        this.#loaded = loaded;
        this.#onloggedout = onloggedout;
        this.#server = server;
    }

    /** The reading view as last fetched. */
    get view(): ReadingView {
        return this.#fresh ?? this.#loaded();
    }

    /**
     * Fetches the reading view again, and with it the closed lists that have been opened, so that all of it is as the
     * server now has it. Answers whether the reading view's list of items changed. A failure keeps what is showing,
     * since the network is often not back yet just after the iPad wakes.
     */
    readonly refresh = async (): Promise<boolean> => this.#reload(true);

    /**
     * Takes the item, and every version of its story in every tab, out of the reading view, here at once and then
     * everywhere. A left-out item is closed the same way, as is one the search found. Answers whether it was saved; if
     * not, the item is back.
     */
    readonly clear = async (item: Closable, state: ItemState): Promise<boolean> => {
        const { ids } = item;
        // Already on its way out, as when its button is clicked twice.
        if (ids.every((id) => this.#gone.has(id))) {
            return true;
        }
        this.#close(ids, justClosed(item, state));
        this.#show('Removed', () => void this.#undo(ids));
        const isSaved = await this.#save(ids, async () => this.#server.markItems(ids, state), "Couldn't save that");
        if (!isSaved) {
            this.#unclose(ids);
        }
        return isSaved;
    };

    /**
     * Restores a closed item, with every version of its story, here at once and then everywhere. Answers whether it was
     * saved; if not, the item is closed again as it was. One closed before the reading view loaded is not among the
     * reading view's items, so the reading view is fetched again, and it shows where it now belongs: in the tabs if it
     * still makes the cut, or else among what was left out or has aged out.
     */
    readonly restore = async (item: ClosedItem): Promise<boolean> => {
        const { ids } = item;
        const before = {
            closed: this.closed.filter((other) => ids.includes(other.id)),
            gone: ids.filter((id) => this.#gone.has(id)),
            reopened: ids.filter((id) => this.#reopened.has(id)),
        };
        this.#reopen(ids);
        this.#show('Restored', () => void this.#closeAgain(item));
        if (!(await this.#save(ids, async () => this.#server.unmarkItems(ids), "Couldn't restore that"))) {
            for (const id of before.gone) {
                this.#gone.add(id);
            }
            for (const id of ids.filter((each) => !before.reopened.includes(each))) {
                this.#reopened.delete(id);
            }
            this.closed = [...this.closed, ...before.closed].toSorted((one, other) =>
                other.closedAt.localeCompare(one.closedAt),
            );
            return false;
        }
        await this.#bring(ids);
        return true;
    };

    /** Shows a note with nothing to undo. */
    readonly say = (message: string): void => {
        this.#show(message, null);
    };

    /** Fetches a closed list when it is first opened, and again if that failed. */
    readonly openClosed = (state: ItemState): void => {
        const list = this.lists[state];
        if (list.items === null && !list.loading) {
            void this.#loadClosed(state, null);
        }
    };

    /** Fetches the items closed before those a closed list holds. */
    readonly moreClosed = (state: ItemState): void => {
        const { next, loading } = this.lists[state];
        if (next !== null && !loading) {
            void this.#loadClosed(state, next);
        }
    };

    /** Takes what the search box now holds, and searches for it once the reader has stopped typing. */
    readonly seek = (query: string): void => {
        this.query = query;
        clearTimeout(this.#searchTimer);
        // Whatever search is going on is for other words.
        this.#searches += 1;
        if (query.trim().length < QUERY_MIN) {
            this.#found = null;
            this.searchProblem = null;
            return;
        }
        this.#searchTimer = setTimeout(() => void this.#search(), PAUSE_MS);
    };

    /** Undoes a close. */
    async #undo(ids: readonly string[]): Promise<void> {
        this.#reopen(ids);
        this.#dismiss();
        if (await this.#save(ids, async () => this.#server.unmarkItems(ids), "Couldn't undo that")) {
            await this.#bring(ids);
        }
    }

    /** Undoes a restore: the item is closed again as it was, now. */
    async #closeAgain(item: ClosedItem): Promise<void> {
        const { ids, state } = item;
        this.#close(ids, justClosed(item, state));
        this.#dismiss();
        if (!(await this.#save(ids, async () => this.#server.markItems(ids, state), "Couldn't undo that"))) {
            this.#unclose(ids);
        }
    }

    /** Shows the items as closed. */
    #close(ids: readonly string[], item: ClosedItem): void {
        for (const id of ids) {
            this.#gone.add(id);
        }
        this.closed = [item, ...this.closed];
    }

    /** Takes back a close that was not saved. */
    #unclose(ids: readonly string[]): void {
        for (const id of ids) {
            this.#gone.delete(id);
        }
        this.closed = this.closed.filter((item) => !ids.includes(item.id));
    }

    /** Shows the items as no longer closed, wherever they were listed as closed. */
    #reopen(ids: readonly string[]): void {
        this.#unclose(ids);
        for (const id of ids) {
            this.#reopened.add(id);
        }
    }

    /**
     * Fetches the reading view again when it does not hold the items just reopened, so that they show where they
     * belong.
     */
    async #bring(ids: readonly string[]): Promise<void> {
        const holds = (item: { ids: readonly string[] }): boolean => item.ids.some((id) => ids.includes(id));
        const { items, leftOut } = this.view;
        const isShown = items.some(holds) || leftOut.some((group) => group.items.some(holds));
        if (!isShown) {
            await this.#reload(false);
        }
    }

    /**
     * Makes a request that changes what is closed, after those made before it, answering whether it worked. The search
     * is told the items have moved, and looks again once the server has answered. A failure says so in a note, or
     * sends the reader to log in.
     */
    async #save(ids: readonly string[], request: () => Promise<void>, failure: string): Promise<boolean> {
        this.#acts += 1;
        for (const id of ids) {
            this.#moved.add(id);
        }
        const earlier = this.#saves;
        const attempt = (async (): Promise<{ error: unknown } | null> => {
            await earlier;
            try {
                await request();
                return null;
            } catch (error) {
                return { error };
            }
        })();
        this.#saves = attempt;
        const failed = await attempt;
        if (failed !== null) {
            // What the search found of them is as it was.
            for (const id of ids) {
                this.#moved.delete(id);
            }
            if (failed.error instanceof LoggedOut) {
                this.#dismiss();
                this.#onloggedout();
            } else {
                this.#show(`${failure}: ${errorText(failed.error)}`, null);
            }
        }
        if (this.query.trim().length >= QUERY_MIN) {
            clearTimeout(this.#searchTimer);
            void this.#search();
        }
        return failed === null;
    }

    /** Waits until no save is going on. */
    async #settled(): Promise<void> {
        const saves = this.#saves;
        await saves;
        if (saves !== this.#saves) {
            await this.#settled();
        }
    }

    /**
     * Fetches the reading view again, `all` of it or the reading view alone, answering whether its list of items
     * changed. Callers that overlap share one fetch, which is made again if the reader closed or restored anything
     * while it was going on.
     */
    async #reload(all: boolean): Promise<boolean> {
        this.#reloadsAll ||= all;
        this.#asks += 1;
        this.#reloading ??= this.#fetch();
        return this.#reloading;
    }

    async #fetch(): Promise<boolean> {
        try {
            return await this.#attempt();
        } catch {
            return false;
        } finally {
            this.#reloading = null;
            this.#reloadsAll = false;
        }
    }

    /** One fetch of the reading view, and another if this one may not hold all that the reader has done. */
    async #attempt(): Promise<boolean> {
        await this.#settled();
        const stamp = `${String(this.#acts)} ${String(this.#asks)}`;
        const all = this.#reloadsAll;
        // A list that is being fetched for the first time is fetched here instead.
        const states = CLOSED.map(({ state }) => state).filter(
            (state) => all && (this.lists[state].items !== null || this.lists[state].loading),
        );
        const [view, lists] = await Promise.all([
            this.#server.loadReadingView(),
            Promise.all(states.map(async (state) => this.#server.loadClosed(state, null))),
        ]);
        if (view === null || lists.includes(null)) {
            this.#onloggedout();
            return false;
        }
        if (stamp !== `${String(this.#acts)} ${String(this.#asks)}`) {
            return this.#attempt();
        }
        const idsOf = (items: readonly TabItem[]): string => items.map((item) => item.id).join(' ');
        // Against what is showing, so that what the reader closed here is no change.
        const isChanged = idsOf(view.items) !== idsOf(this.live);
        this.#fresh = view;
        if (all) {
            this.#startAfresh(states, lists);
        }
        return isChanged;
    }

    /** Replaces the closed lists with what the server now answers, which already holds all the reader has done. */
    #startAfresh(states: readonly ItemState[], lists: readonly (Closed | null)[]): void {
        for (const [index, state] of states.entries()) {
            const answer = lists[index];
            if (answer !== undefined && answer !== null) {
                this.#listTurns[state] += 1;
                this.lists[state] = { items: answer.items, next: answer.next, loading: false, problem: null };
            }
        }
        this.#gone.clear();
        this.#reopened.clear();
        this.closed = [];
    }

    /** Fetches the items of a closed list closed before `before`, or the latest ones, which replace what it holds. */
    async #loadClosed(state: ItemState, before: string | null): Promise<void> {
        const list = this.lists[state];
        const turn = this.#listTurns[state] + 1;
        this.#listTurns[state] = turn;
        list.loading = true;
        list.problem = null;
        let answer: Closed | null;
        try {
            answer = await this.#server.loadClosed(state, before);
        } catch (error) {
            if (turn === this.#listTurns[state]) {
                list.loading = false;
                list.problem = errorText(error);
            }
            return;
        }
        if (turn !== this.#listTurns[state]) {
            return;
        }
        list.loading = false;
        if (answer === null) {
            this.#onloggedout();
            return;
        }
        list.items = before === null ? answer.items : [...(list.items ?? []), ...answer.items];
        list.next = answer.next;
    }

    /** Searches for what the box holds, and shows the answer unless the reader has typed or acted since. */
    async #search(): Promise<void> {
        const words = this.query.trim();
        if (words.length < QUERY_MIN) {
            return;
        }
        this.#searches += 1;
        const turn = this.#searches;
        await this.#settled();
        const acts = this.#acts;
        let answer: Found | null;
        try {
            answer = await this.#server.findItems(words);
        } catch (error) {
            if (turn === this.#searches) {
                this.searchProblem = errorText(error);
            }
            return;
        }
        // A close or a restore made meanwhile searches again when it is saved.
        if (turn !== this.#searches || acts !== this.#acts) {
            return;
        }
        if (answer === null) {
            this.#onloggedout();
            return;
        }
        this.#found = { ...answer, words };
        this.searchProblem = null;
        this.#moved.clear();
    }

    #daysOf(state: ItemState): ClosedDay[] {
        return closedDays(
            this.closed.filter((item) => item.state === state),
            this.lists[state].items ?? [],
            this.#reopened,
        );
    }

    #dismiss(): void {
        clearTimeout(this.#noteTimer);
        this.note = null;
    }

    #show(message: string, undo: (() => void) | null): void {
        this.note = { message, undo };
        clearTimeout(this.#noteTimer);
        this.#noteTimer = setTimeout(() => {
            this.note = null;
        }, NOTE_MS);
    }
}
