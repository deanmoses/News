import type { ClosedItem, ItemState, LeftOut, Page, PageItem } from '@news/shared';
import { SvelteSet } from 'svelte/reactivity';
import { errorText } from '#lib/http.ts';
import { loadPage, markItems, unmarkItems } from './api.ts';
import { type Closable, justClosed } from './closed.ts';
import { type Section, sections } from './sections.ts';

/** How long a note shows. */
const NOTE_MS = 6000;

const SERVER = { loadPage, markItems, unmarkItems };

/** The requests this makes, so a test can stand in for the server. */
export type Server = typeof SERVER;

/** What the toast says, with what its Undo does; null for a note with nothing to undo. */
export interface Note {
    message: string;
    undo: (() => void) | null;
}

export interface ReadingOptions {
    /** The page as the route loaded it. */
    loaded: () => Page;
    /** Called when the server answers that nobody is logged in. */
    onloggedout: () => void;
    server?: Server;
}

/**
 * What the reader has on the page and does to it: closing an item, undoing that, and restoring a closed one. Each
 * shows at once and is then saved; one that could not be saved is taken back, with a note saying why.
 */
export class Reading {
    /** How many times an item has been closed or restored, so that the search knows to look again. */
    writes = $state(0);
    /** How many times the page has been fetched again, so that the closed list knows to be. */
    fetches = $state(0);
    /** The items closed since the page loaded, as the closed list shows them, the latest first. */
    closed = $state<ClosedItem[]>([]);
    /**
     * The items restored, or closed and then undone, since the page was last fetched: a closed list the server answered
     * before then may still hold them, and must not show them.
     */
    readonly reopened = new SvelteSet<string>();
    /** The note showing now. */
    note = $state<Note | null>(null);

    readonly #loaded: () => Page;
    readonly #onloggedout: () => void;
    readonly #server: Server;
    /** The page as fetched again on coming back to it, which replaces what it loaded with. */
    #fresh = $state.raw<Page | null>(null);
    /** The items closed since the page loaded, by id. */
    readonly #gone = new SvelteSet<string>();
    #noteTimer: ReturnType<typeof setTimeout> | undefined;

    /** The page's items still to be read, best first. */
    readonly live: PageItem[] = $derived(this.page.items.filter((item) => item.ids.every((id) => !this.#gone.has(id))));
    /** What each tab shows of them. */
    readonly shown: Record<PageItem['tab'], Section> = $derived(sections(this.live));
    /** What was left out or aged out and is not closed, without the reasons that have nothing left under them. */
    readonly leftOut: LeftOut[] = $derived(
        this.page.leftOut
            .map((group) => ({ ...group, items: group.items.filter((item) => !this.#gone.has(item.id)) }))
            .filter((group) => group.items.length > 0),
    );

    constructor({ loaded, onloggedout, server = SERVER }: ReadingOptions) {
        this.#loaded = loaded;
        this.#onloggedout = onloggedout;
        this.#server = server;
    }

    /** The page as last fetched. */
    get page(): Page {
        return this.#fresh ?? this.#loaded();
    }

    /**
     * Fetches the page again, keeping anything just closed, and answers whether its list of items changed. A failure
     * keeps what is showing, since the network is often not back yet just after the iPad wakes.
     */
    readonly refresh = async (): Promise<boolean> => {
        let next: Page | null;
        try {
            next = await this.#server.loadPage();
        } catch {
            return false;
        }
        if (next === null) {
            this.#onloggedout();
            return false;
        }
        const idsOf = (page: Page): string => page.items.map((item) => item.id).join(' ');
        const isChanged = idsOf(next) !== idsOf(this.page);
        this.#fresh = next;
        // The closed lists are fetched again with the page, so what they then hold is as the server has it.
        this.reopened.clear();
        this.fetches += 1;
        return isChanged;
    };

    /**
     * Takes the item, and every version of its story in every tab, off the page, here at once and then everywhere. A
     * left-out item is closed the same way. Answers whether it was saved; if not, the item is back.
     */
    readonly clear = async (item: Closable, state: ItemState): Promise<boolean> => {
        const { ids } = item;
        this.#hide(ids);
        this.closed = [justClosed(item, state), ...this.closed];
        this.#show('Removed', () => void this.#undo(ids));
        const isSaved = await this.#save(async () => this.#server.markItems(ids, state), "Couldn't save that");
        if (!isSaved) {
            this.#unhide(ids);
        }
        return isSaved;
    };

    /**
     * Restores a closed item, with every version of its story, answering whether it did. One closed before the page
     * loaded is not among the page's items, so the page is fetched again, and it shows where it now belongs: on the
     * page if it is still young enough, or else among what was left out or has aged out.
     */
    readonly restore = async (item: ClosedItem): Promise<boolean> => {
        if (!(await this.#save(async () => this.#server.unmarkItems(item.ids), "Couldn't restore that"))) {
            return false;
        }
        const isKnown = this.page.items.some((other) => other.ids.some((id) => item.ids.includes(id)));
        this.#unhide(item.ids);
        this.#show('Restored', () => void this.#closeAgain(item));
        if (!isKnown) {
            await this.refresh();
        }
        return true;
    };

    /** Undoes a close. */
    async #undo(ids: readonly string[]): Promise<void> {
        this.#unhide(ids);
        this.#dismiss();
        await this.#save(async () => this.#server.unmarkItems(ids), "Couldn't undo that");
    }

    /** Undoes a restore: the item is closed again as it was, now. */
    async #closeAgain(item: ClosedItem): Promise<void> {
        this.#hide(item.ids);
        this.closed = [justClosed(item, item.state), ...this.closed];
        this.#dismiss();
        if (!(await this.#save(async () => this.#server.markItems(item.ids, item.state), "Couldn't undo that"))) {
            this.#unhide(item.ids);
        }
    }

    /** Makes a request that changes what is closed, answering whether it worked and saying so in a note when it did not. */
    async #save(request: () => Promise<void>, failure: string): Promise<boolean> {
        let isSaved = true;
        try {
            await request();
        } catch (error) {
            this.#show(`${failure}: ${errorText(error)}`, null);
            isSaved = false;
        }
        this.writes += 1;
        return isSaved;
    }

    #hide(ids: readonly string[]): void {
        for (const id of ids) {
            this.#gone.add(id);
        }
    }

    #unhide(ids: readonly string[]): void {
        for (const id of ids) {
            this.#gone.delete(id);
            this.reopened.add(id);
        }
        this.closed = this.closed.filter((item) => !ids.includes(item.id));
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
