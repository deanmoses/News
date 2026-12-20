import {
    type Closed,
    type ClosedItem,
    type Found,
    type FoundItem,
    type ItemState,
    type LeftOut,
    type Place,
    type ReadingView,
    type SourceKind,
    type TabItem,
    TAUGHT_AFTER,
    type TaughtAct,
} from '@news/shared';
import { SvelteSet } from 'svelte/reactivity';
import { errorText } from '#lib/http.ts';
import { KINDS } from '#lib/kinds.ts';
import { Acts } from './acts.svelte.ts';
import { LoggedOut, findItems, loadClosed, loadReadingView, markItems, unmarkItems } from './api.ts';
import { CLOSED, type Closable, type ClosedDay, closedDays, justClosed } from './closed.ts';
import { type Section, sections } from './sections.ts';

/** How long a note shows. */
const NOTE_MS = 6000;
/** How long the user is told that people they follow have read an item too. */
const TOGETHER_MS = 2000;
/** How long the user has to stop typing before the search runs. */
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

/**
 * What fetching the reading view again did: its list of items `changed` or is the `same`, or it `failed` and what was
 * showing still is.
 */
export type Refreshed = 'changed' | 'same' | 'failed';

/** What the user has just read that people they follow have read too. */
export interface Together {
    usernames: readonly string[];
}

/** What the toast says, with what its Undo does; null for a note with nothing to undo. */
export interface Note {
    message: string;
    undo: (() => void) | null;
}

/** One of the two lists of what the user closed in a tab, as the server answered it. */
export interface ClosedList {
    /** The items fetched so far, the latest first; null until the list is first opened. */
    items: ClosedItem[] | null;
    /** What to ask for to get the items closed before those; null when there are none. */
    next: string | null;
    loading: boolean;
    /** Why it could not be fetched; null when it could. */
    problem: string | null;
}

/** What a search found and the user has not since moved, in the reading view's sections. */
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
    /** Whether nothing can be closed or put back: the reading view is a trial's, which is only looked at. */
    frozen?: () => boolean;
}

function emptyList(): ClosedList {
    return { items: null, next: null, loading: false, problem: null };
}

/** Something of each tab. */
type ByTab<Value> = Record<SourceKind, Value>;

function byTab<Value>(valueOf: (tab: SourceKind) => Value): ByTab<Value> {
    return { read: valueOf('read'), watch: valueOf('watch'), listen: valueOf('listen') };
}

/** One closed list, by what was done with the items in it and the tab they are of. */
interface Which {
    state: ItemState;
    tab: SourceKind;
}

const EVERY_LIST: readonly Which[] = CLOSED.flatMap(({ state }) => KINDS.map(({ kind }) => ({ state, tab: kind })));

/**
 * Everything the user has in front of them and does to it: the reading view, the two lists of what they closed
 * in each tab and what a search found, with closing an item, undoing that and restoring a closed one. It alone holds what the server
 * answered, and every list is that with what the user has done since laid over it. So an item closed or restored
 * anywhere moves at once everywhere, and is then saved; one that could not be saved is put back, with a note saying
 * why.
 *
 * Saves reach the server in the order they were made. Nothing the server answers replaces what is showing unless it was
 * asked for after every save had finished, so an answer never undoes what the user has just done.
 */
export class Reading {
    /** The two closed lists of each tab as the server answered them. */
    readonly lists = $state<Record<ItemState, ByTab<ClosedList>>>({
        read: byTab(emptyList),
        skipped: byTab(emptyList),
    });
    /** What is in the search box. */
    query = $state('');
    /** Why the latest search failed; null when it did not. */
    searchProblem = $state<string | null>(null);
    /** The folded sections the user has opened in each tab, by label, so that each is as they left it when they come back. */
    readonly unfolded: ByTab<SvelteSet<string>> = byTab(() => new SvelteSet<string>());
    /** The note showing now. */
    note = $state<Note | null>(null);
    /** Whom the user has just read something in common with, for a moment; null the rest of the time. */
    together = $state.raw<Together | null>(null);

    readonly #loaded: () => ReadingView;
    readonly #onloggedout: () => void;
    readonly #server: Server;
    /** The reading view as fetched again on coming back to it, which replaces what it loaded with. */
    #fresh = $state.raw<ReadingView | null>(null);
    /** What the user has done, which every list is shown with. */
    readonly #acts = new Acts();
    /** The last act the reading view was fetched after, which its answer holds, as it does all before it. */
    #viewAsOf = $state(0);
    /** The same for the closed lists. */
    #listsAsOf = $state(0);
    /**
     * What the latest search found, with the words it was for and the last act it holds; null while the box holds too
     * little to search.
     */
    #found = $state.raw<(Found & { words: string; asOf: number }) | null>(null);

    /** The saves still to finish, one after another. It never rejects. */
    #saves: Promise<unknown> = Promise.resolve();
    /** How many times the reading view has been asked for again. */
    #asks = 0;
    /** The fetch of the reading view going on now, which every caller waits on. */
    #reloading: Promise<Refreshed> | null = null;
    /** Whether that fetch is to bring the closed lists with it and start afresh. */
    #reloadsAll = false;
    /** How many fetches each closed list has begun, so that an answer overtaken by a later one is dropped. */
    readonly #listTurns: Record<ItemState, ByTab<number>> = { read: byTab(() => 0), skipped: byTab(() => 0) };
    /** The same for the search. */
    #searches = 0;
    #searchTimer: ReturnType<typeof setTimeout> | undefined;
    #noteTimer: ReturnType<typeof setTimeout> | undefined;
    #togetherTimer: ReturnType<typeof setTimeout> | undefined;

    /** The reading view's items still to be read, best first. */
    readonly live: TabItem[] = $derived(
        this.view.items.filter((item) => item.ids.every((id) => !this.#acts.isClosed(id, this.#viewAsOf))),
    );
    /** What each tab shows of them. */
    readonly shown: Record<TabItem['tab'], Section> = $derived(sections(this.live));
    /**
     * The tabs there are, in their order: those with anything in them, be it only in their folded sections, or the
     * articles when none has.
     */
    readonly tabs: SourceKind[] = $derived.by(() => {
        const filled = KINDS.map(({ kind }) => kind).filter(
            (kind) =>
                this.live.some((item) => item.tab === kind) ||
                this.leftOut[kind].length > 0 ||
                CLOSED.some(({ state }) => this.hasClosed[state][kind]),
        );
        return filled.length > 0 ? filled : ['read'];
    });
    /** What of each tab was left out or aged out and is not closed, without the reasons with nothing left under them. */
    readonly leftOut: ByTab<LeftOut[]> = $derived(
        byTab((tab) =>
            this.view.leftOut
                .map((group) => ({
                    ...group,
                    items: group.items.filter(
                        (item) => item.tab === tab && !this.#acts.isClosed(item.id, this.#viewAsOf),
                    ),
                }))
                .filter((group) => group.items.length > 0),
        ),
    );
    /** Each closed list as it shows: what was just closed, then what the server answered, under the day of each. */
    readonly days: Record<ItemState, ByTab<ClosedDay[]>> = $derived({
        read: byTab((tab) => this.#daysOf({ state: 'read', tab })),
        skipped: byTab((tab) => this.#daysOf({ state: 'skipped', tab })),
    });
    /** Whether each closed list has anything in it, as far as is known before it is opened. */
    readonly hasClosed: Record<ItemState, ByTab<boolean>> = $derived({
        read: byTab((tab) => this.#hasClosed({ state: 'read', tab })),
        skipped: byTab((tab) => this.#hasClosed({ state: 'skipped', tab })),
    });
    /** What the search found, without what the user has moved since; null when there is nothing to show for it. */
    readonly found: Search | null = $derived.by(() => {
        const found = this.#found;
        if (found === null) {
            return null;
        }
        const stays = (item: { ids: readonly string[] }): boolean =>
            item.ids.every((id) => !this.#acts.hasMoved(id, found.asOf));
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

    readonly #frozen: () => boolean;

    constructor({ loaded, onloggedout, server = SERVER, frozen = () => false }: ReadingOptions) {
        this.#loaded = loaded;
        this.#onloggedout = onloggedout;
        this.#server = server;
        this.#frozen = frozen;
    }

    /** Whether nothing can be closed or put back, as in a trial's reading view, which is only looked at. */
    get isFrozen(): boolean {
        return this.#frozen();
    }

    /** The reading view as last fetched. */
    get view(): ReadingView {
        return this.#fresh ?? this.#loaded();
    }

    /**
     * Whether the user is still told what closing an item either way, or restoring one, means: until they have done it
     * `TAUGHT_AFTER` times.
     */
    readonly teaches = (act: TaughtAct): boolean =>
        this.view.timesDone[act] + this.#acts.times(act, this.#viewAsOf) < TAUGHT_AFTER;

    /** The items closed since the closed lists were last fetched with the reading view, the latest first. */
    get closed(): ClosedItem[] {
        return this.#acts.closed(this.#listsAsOf);
    }

    /**
     * Fetches the reading view again, and with it the closed lists that have been opened, so that all of it is as the
     * server now has it. A failure keeps what is showing, since the network is often not back yet just after the iPad
     * wakes.
     */
    readonly refresh = async (): Promise<Refreshed> => this.#reload(true);

    /**
     * Fetches the reading view again if the news of what the user has just followed has come, so that it comes in all at
     * once and until then nothing moves.
     */
    readonly refreshOnceCome = async (): Promise<void> => {
        let view: ReadingView | null;
        try {
            view = await this.#server.loadReadingView();
        } catch {
            // The next time it is asked will do.
            return;
        }
        if (view?.isComing !== true) {
            await this.refresh();
        }
    };

    /**
     * Takes the item, and every version of its cluster in every tab, out of the reading view, here at once and then
     * everywhere. A left-out item is closed the same way, as is one the search found; `place` says where it was drawn, for the
     * record of it alone. Answers whether it was saved; if not, the item is back.
     */
    readonly clear = async (item: Closable, state: ItemState, place: Place): Promise<boolean> => {
        const { ids } = item;
        // Already on its way out, as when its button is clicked twice.
        if (ids.every((id) => this.#acts.isClosed(id, this.#viewAsOf))) {
            return true;
        }
        this.#show('Removed', () => void this.#undo(ids));
        if (state === 'read' && item.readBy.length > 0) {
            this.#celebrate(item.readBy);
        }
        return this.#save(
            ids,
            this.#everyTab(item).map((each) => justClosed(each, state)),
            async () => this.#server.markItems(ids, state, place),
            "Couldn't save that",
            state,
        );
    };

    /**
     * Restores a closed item, with every version of its cluster, here at once and then everywhere. Answers whether it was
     * saved; if not, the item is closed again as it was. One closed before the reading view loaded is not among the
     * reading view's items, so the reading view is fetched again, and it shows where it now belongs: in the tabs if it
     * still makes the cut, or else among what was left out or has aged out.
     */
    readonly restore = async (item: ClosedItem): Promise<boolean> => {
        const { ids, state } = item;
        const its = this.#everyTab(item);
        this.#show('Restored', () => void this.#closeAgain(ids, its, state));
        const unmark = async (): Promise<void> => this.#server.unmarkItems(ids);
        if (!(await this.#save(ids, null, unmark, "Couldn't restore that", 'restore'))) {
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
    readonly openClosed = (state: ItemState, tab: SourceKind): void => {
        const list = this.lists[state][tab];
        if (list.items === null && !list.loading) {
            void this.#loadClosed({ state, tab }, null);
        }
    };

    /** Fetches the items closed before those a closed list holds. */
    readonly moreClosed = (state: ItemState, tab: SourceKind): void => {
        const { next, loading } = this.lists[state][tab];
        if (next !== null && !loading) {
            void this.#loadClosed({ state, tab }, next);
        }
    };

    /** Takes what the search box now holds, and searches for it once the user has stopped typing. */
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
        this.#dismiss();
        if (await this.#save(ids, null, async () => this.#server.unmarkItems(ids, 'undo'), "Couldn't undo that")) {
            await this.#bring(ids);
        }
    }

    /** Undoes a restore: `its`, the item in each tab it was in, are closed again as they were, now. */
    async #closeAgain(ids: readonly string[], its: readonly Closable[], state: ItemState): Promise<void> {
        this.#dismiss();
        await this.#save(
            ids,
            its.map((each) => justClosed(each, state)),
            // Where it was first closed is not known here.
            async () => this.#server.markItems(ids, state, null, true),
            "Couldn't undo that",
        );
    }

    /**
     * The item, and the version of its cluster that each other tab has, as far as is known here: each tab lists its own
     * among what was closed.
     */
    #everyTab(item: Closable): Closable[] {
        const { items, leftOut } = this.view;
        const known: Closable[] = [
            item,
            ...items,
            ...leftOut.flatMap((group) => group.items),
            ...this.closed,
            ...EVERY_LIST.flatMap(({ state, tab }) => this.lists[state][tab].items ?? []),
        ].filter((each) => each.ids.some((id) => item.ids.includes(id)));
        return KINDS.flatMap(({ kind }) => known.find((each) => each.tab === kind) ?? []);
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
     * Shows the items as closed, as `closed` has them in each tab, or as restored when it is null, and makes the request that saves
     * that after those made before it, answering whether it worked. The search looks again once the server has
     * answered. A failure puts the items back and says so in a note, or sends the user to log in. `taught` says which of
     * the things the user is told the meaning of this is a time of; an undo is none.
     */
    async #save(
        ids: readonly string[],
        closed: readonly ClosedItem[] | null,
        request: () => Promise<void>,
        failure: string,
        taught: TaughtAct | null = null,
    ): Promise<boolean> {
        const act = this.#acts.add(ids, closed, taught);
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
            this.#acts.drop(act);
            if (failed.error instanceof LoggedOut) {
                this.#dismiss();
                this.#onloggedout();
            } else {
                this.together = null;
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
     * Fetches the reading view again, `all` of it or the reading view alone. Callers that overlap share one fetch,
     * which is made again if the user closed or restored anything while it was going on.
     */
    async #reload(all: boolean): Promise<Refreshed> {
        this.#reloadsAll ||= all;
        this.#asks += 1;
        this.#reloading ??= this.#fetch();
        return this.#reloading;
    }

    async #fetch(): Promise<Refreshed> {
        try {
            return await this.#attempt();
        } catch {
            return 'failed';
        } finally {
            this.#reloading = null;
            this.#reloadsAll = false;
        }
    }

    /** One fetch of the reading view, and another if this one may not hold all that the user has done. */
    async #attempt(): Promise<Refreshed> {
        await this.#settled();
        const stamp = `${String(this.#acts.latest)} ${String(this.#asks)}`;
        const all = this.#reloadsAll;
        // A list that is being fetched for the first time is fetched here instead.
        const opened = EVERY_LIST.filter(
            ({ state, tab }) => all && (this.lists[state][tab].items !== null || this.lists[state][tab].loading),
        );
        const [view, lists] = await Promise.all([
            this.#server.loadReadingView(),
            Promise.all(opened.map(async ({ state, tab }) => this.#server.loadClosed(state, tab, null))),
        ]);
        if (view === null || lists.includes(null)) {
            this.#onloggedout();
            return 'failed';
        }
        if (stamp !== `${String(this.#acts.latest)} ${String(this.#asks)}`) {
            return this.#attempt();
        }
        const idsOf = (items: readonly TabItem[]): string => items.map((item) => item.id).join(' ');
        // Against what is showing, so that what the user closed here is no change.
        const isChanged = idsOf(view.items) !== idsOf(this.live);
        this.#fresh = view;
        this.#viewAsOf = this.#acts.latest;
        if (all) {
            this.#startAfresh(opened, lists);
        }
        return isChanged ? 'changed' : 'same';
    }

    /** Replaces the closed lists with what the server now answers, which already holds all the user has done. */
    #startAfresh(opened: readonly Which[], lists: readonly (Closed | null)[]): void {
        for (const [index, { state, tab }] of opened.entries()) {
            const answer = lists[index];
            if (answer !== undefined && answer !== null) {
                this.#listTurns[state][tab] += 1;
                this.lists[state][tab] = { items: answer.items, next: answer.next, loading: false, problem: null };
            }
        }
        this.#listsAsOf = this.#acts.latest;
    }

    /** Fetches the items of a closed list closed before `before`, or the latest ones, which replace what it holds. */
    async #loadClosed({ state, tab }: Which, before: string | null): Promise<void> {
        const list = this.lists[state][tab];
        const turns = this.#listTurns[state];
        const turn = turns[tab] + 1;
        turns[tab] = turn;
        list.loading = true;
        list.problem = null;
        let answer: Closed | null;
        try {
            answer = await this.#server.loadClosed(state, tab, before);
        } catch (error) {
            if (turn === turns[tab]) {
                list.loading = false;
                list.problem = errorText(error);
            }
            return;
        }
        if (turn !== turns[tab]) {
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

    /** Searches for what the box holds, and shows the answer unless the user has typed or acted since. */
    async #search(): Promise<void> {
        const words = this.query.trim();
        if (words.length < QUERY_MIN) {
            return;
        }
        this.#searches += 1;
        const turn = this.#searches;
        await this.#settled();
        const asOf = this.#acts.latest;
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
        if (turn !== this.#searches || asOf !== this.#acts.latest) {
            return;
        }
        if (answer === null) {
            this.#onloggedout();
            return;
        }
        this.#found = { ...answer, words, asOf };
        this.searchProblem = null;
    }

    #daysOf({ state, tab }: Which): ClosedDay[] {
        return closedDays(
            this.closed.filter((item) => item.state === state && item.tab === tab),
            this.lists[state][tab].items ?? [],
            (id) => this.#acts.hasMoved(id, this.#listsAsOf),
        );
    }

    #hasClosed({ state, tab }: Which): boolean {
        const { items, next } = this.lists[state][tab];
        return (
            this.days[state][tab].length > 0 ||
            (items === null ? this.view.hasClosed[state].includes(tab) : next !== null)
        );
    }

    #dismiss(): void {
        clearTimeout(this.#noteTimer);
        this.note = null;
        this.together = null;
    }

    /** Tells the user for a moment that `usernames` have read what they just did. Nobody else is told. */
    #celebrate(usernames: readonly string[]): void {
        this.together = { usernames };
        clearTimeout(this.#togetherTimer);
        this.#togetherTimer = setTimeout(() => {
            this.together = null;
        }, TOGETHER_MS);
    }

    #show(message: string, undo: (() => void) | null): void {
        this.note = { message, undo };
        clearTimeout(this.#noteTimer);
        this.#noteTimer = setTimeout(() => {
            this.note = null;
        }, NOTE_MS);
    }
}
