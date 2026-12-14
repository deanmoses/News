<!--
  @component

  The page: three tabs of what is most worth the reader's time, best first, each showing only the top of its list
-->
<script lang="ts">
    import {
        type ClosedItem,
        type ItemState,
        type Page,
        type PageItem,
        SOURCE_KIND,
        type SourceKind,
    } from '@news/shared';
    import { goto } from '$app/navigation';
    import { SvelteSet } from 'svelte/reactivity';
    import { errorText } from '#lib/auth/api.ts';
    import Closed from '#lib/page/Closed.svelte';
    import Entry from '#lib/page/Entry.svelte';
    import LeftOut from '#lib/page/LeftOut.svelte';
    import Search from '#lib/page/Search.svelte';
    import Tabs from '#lib/page/Tabs.svelte';
    import Toast from '#lib/page/Toast.svelte';
    import { loadPage, markItems, unmarkItems } from '#lib/page/api.ts';
    import { type Closable, justClosed } from '#lib/page/closed.ts';
    import { onReturn } from '#lib/page/return.ts';
    import { sections } from '#lib/page/sections.ts';
    import type { PageProps } from './$types';

    /** How long the toast shows. */
    const TOAST_MS = 6000;
    /** What a tab says once nothing is left in it. */
    const EMPTY = { read: "That's everything.", watch: 'Nothing to watch.', listen: 'Nothing to listen to.' } as const;

    let { data }: PageProps = $props();
    let tab = $state<SourceKind>('read');
    /** Whether the search shows in place of the tabs' items. */
    let searching = $state(false);
    /** How many times an item has been closed or put back, so that the search knows to look again. */
    let writes = $state(0);
    /** The items cleared since the page loaded, by id. */
    const gone = new SvelteSet<string>();
    /** The same items as the closed list shows them, the latest first. */
    let closed = $state<ClosedItem[]>([]);
    /** The note showing now, with what its Undo does; null for a note with nothing to undo. */
    let toast = $state<{ message: string; undo: (() => void) | null } | null>(null);
    let toastTimer: ReturnType<typeof setTimeout> | undefined;

    /** The page as fetched again on coming back to it, which replaces what it loaded with. */
    let fresh = $state<Page | null>(null);
    let page = $derived(fresh ?? data);

    let live = $derived(page.items.filter((item) => item.ids.every((id) => !gone.has(id))));
    let shown = $derived(sections(live));
    let leftOut = $derived(
        page.leftOut
            .map((group) => ({ ...group, items: group.items.filter((item) => !gone.has(item.id)) }))
            .filter((group) => group.items.length > 0),
    );

    $effect(() => onReturn(() => void refresh()));

    /**
     * Fetches the page again, keeping the tab and anything just cleared, and goes back to the top if the list changed.
     * A failure keeps what is showing, since the network is often not back yet just after the iPad wakes.
     *
     * @param stay whether to leave the reader where they are even if the list changed
     */
    async function refresh(stay = false): Promise<void> {
        let next: Page | null;
        try {
            next = await loadPage();
        } catch {
            return;
        }
        if (next === null) {
            await goto('/login');
            return;
        }
        const changed = next.items.map((item) => item.id).join(' ') !== page.items.map((item) => item.id).join(' ');
        fresh = next;
        if (changed && !stay) {
            window.scrollTo(0, 0);
        }
    }

    function show(message: string, revert: (() => void) | null): void {
        toast = { message, undo: revert };
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            toast = null;
        }, TOAST_MS);
    }

    function restore(ids: readonly string[]): void {
        for (const id of ids) {
            gone.delete(id);
        }
        closed = closed.filter((item) => !ids.includes(item.id));
    }

    /**
     * Takes the item, and every version of its story in every tab, off the page, here at once and then everywhere. A
     * left-out item is closed the same way.
     */
    async function clear(item: Closable, state: ItemState): Promise<void> {
        const { ids } = item;
        for (const id of ids) {
            gone.add(id);
        }
        closed = [justClosed(item, state, new Date()), ...closed];
        show('Removed', () => void undo(ids));
        try {
            await markItems(ids, state);
        } catch (error) {
            restore(ids);
            show(`Couldn't save that: ${errorText(error)}`, null);
        }
        writes += 1;
    }

    async function undo(ids: readonly string[]): Promise<void> {
        restore(ids);
        toast = null;
        try {
            await unmarkItems(ids);
        } catch (error) {
            show(`Couldn't undo that: ${errorText(error)}`, null);
        }
        writes += 1;
    }

    /**
     * Puts an item from the closed list back, with every version of its story. One closed before the page loaded is
     * not among the page's items, so the page is fetched again, and it shows if it is still young enough to.
     */
    async function putBack(item: ClosedItem): Promise<boolean> {
        try {
            await unmarkItems(item.ids);
        } catch (error) {
            show(`Couldn't put that back: ${errorText(error)}`, null);
            writes += 1;
            return false;
        }
        const known = page.items.some((other) => other.ids.some((id) => item.ids.includes(id)));
        restore(item.ids);
        show('Put back', () => void closeAgain(item));
        writes += 1;
        if (!known) {
            await refresh(true);
        }
        return true;
    }

    /** Undoes a put back: the item is closed again as it was, now. */
    async function closeAgain(item: ClosedItem): Promise<void> {
        for (const id of item.ids) {
            gone.add(id);
        }
        closed = [{ ...item, closedAt: new Date().toISOString() }, ...closed];
        toast = null;
        try {
            await markItems(item.ids, item.state);
        } catch (error) {
            restore(item.ids);
            show(`Couldn't undo that: ${errorText(error)}`, null);
        }
        writes += 1;
    }
</script>

{#snippet entries(items: PageItem[], shape: 'card' | 'row' | 'line')}
    {#each items as item (item.id)}
        <Entry {item} onclear={(state: ItemState) => void clear(item, state)} {shape} />
    {/each}
{/snippet}

<main>
    <Tabs run={page.run} bind:searching bind:tab />

    {#if searching}
        <Search
            onclear={(item: Closable, state: ItemState) => void clear(item, state)}
            onclose={() => {
                searching = false;
            }}
            onputback={(item: ClosedItem) => void putBack(item)}
            {writes}
        />
    {/if}

    {#each SOURCE_KIND.options as kind (kind)}
        {@const { cards, rows, list } = shown[kind]}
        <section hidden={searching || tab !== kind}>
            {#if cards.length > 0}
                <div class="cards">{@render entries(cards, 'card')}</div>
                {#if rows.length > 0}<hr />{/if}
            {/if}
            {@render entries(rows, 'row')}
            {#if list.length > 0}
                <hr />
                <ul>{@render entries(list, 'line')}</ul>
            {/if}
            {#if cards.length === 0 && rows.length === 0}
                <div class="empty">{EMPTY[kind]}</div>
            {/if}
            {#if kind === 'read'}
                <hr />
                <LeftOut groups={leftOut} onclear={(item: Closable, state: ItemState) => void clear(item, state)} />
                <Closed fetched={page} onputback={putBack} recent={closed} />
            {/if}
        </section>
    {/each}
</main>

{#if toast !== null}
    {@const { message, undo: onundo } = toast}
    <Toast {message} onundo={onundo ?? undefined} />
{/if}

<style>
    main {
        max-width: 1040px;
        margin: 0 auto;
        padding: 32px 24px 80px;
    }

    hr {
        margin: 36px 0 20px;
        border: 0;
        border-top: 1px solid var(--line);
    }

    .cards {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
        gap: 20px;
    }

    ul {
        margin: 8px 0 12px;
        padding: 0;
        list-style: none;
        columns: 2 380px;
        column-gap: 32px;
    }

    .empty {
        padding: 60px 0;
        color: var(--mut);
        font: italic 18px var(--serif);
        text-align: center;
    }
</style>
