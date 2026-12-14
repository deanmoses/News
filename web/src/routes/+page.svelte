<!--
  @component

  The page: three tabs of what is most worth the reader's time, best first, each showing only the top of its list
-->
<script lang="ts">
    import { type ItemState, type Page, type PageItem, SOURCE_KIND, type SourceKind } from '@news/shared';
    import { goto } from '$app/navigation';
    import { SvelteSet } from 'svelte/reactivity';
    import { errorText } from '#lib/auth/api.ts';
    import Entry from '#lib/page/Entry.svelte';
    import LeftOut from '#lib/page/LeftOut.svelte';
    import Tabs from '#lib/page/Tabs.svelte';
    import Toast from '#lib/page/Toast.svelte';
    import { loadPage, markItems, unmarkItems } from '#lib/page/api.ts';
    import { onReturn } from '#lib/page/return.ts';
    import { sections } from '#lib/page/sections.ts';
    import type { PageProps } from './$types';

    /** How long the toast shows. */
    const TOAST_MS = 6000;
    /** What a tab says once nothing is left in it. */
    const EMPTY = { read: "That's everything.", watch: 'Nothing to watch.', listen: 'Nothing to listen to.' } as const;

    let { data }: PageProps = $props();
    let tab = $state<SourceKind>('read');
    /** The items cleared since the page loaded, by id. */
    const gone = new SvelteSet<string>();
    let toast = $state<{ message: string; ids: readonly string[] | null } | null>(null);
    let toastTimer: ReturnType<typeof setTimeout> | undefined;

    /** The page as fetched again on coming back to it, which replaces what it loaded with. */
    let fresh = $state<Page | null>(null);
    let page = $derived(fresh ?? data);

    let live = $derived(page.items.filter((item) => item.ids.every((id) => !gone.has(id))));
    let shown = $derived(sections(live));

    $effect(() => onReturn(() => void refresh()));

    /**
     * Fetches the page again, keeping the tab and anything just cleared, and goes back to the top if the list changed.
     * A failure keeps what is showing, since the network is often not back yet just after the iPad wakes.
     */
    async function refresh(): Promise<void> {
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
        if (changed) {
            window.scrollTo(0, 0);
        }
    }

    function show(message: string, ids: readonly string[] | null): void {
        toast = { message, ids };
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            toast = null;
        }, TOAST_MS);
    }

    function restore(ids: readonly string[]): void {
        for (const id of ids) {
            gone.delete(id);
        }
    }

    /** Takes the item, and every version of its story in every tab, off the page, here at once and then everywhere. */
    async function clear(item: PageItem, state: ItemState): Promise<void> {
        const { ids } = item;
        for (const id of ids) {
            gone.add(id);
        }
        show('Removed', ids);
        try {
            await markItems(ids, state);
        } catch (error) {
            restore(ids);
            show(`Couldn't save that: ${errorText(error)}`, null);
        }
    }

    async function undo(ids: readonly string[]): Promise<void> {
        restore(ids);
        toast = null;
        try {
            await unmarkItems(ids);
        } catch (error) {
            show(`Couldn't undo that: ${errorText(error)}`, null);
        }
    }
</script>

{#snippet entries(items: PageItem[], shape: 'card' | 'row' | 'line')}
    {#each items as item (item.id)}
        <Entry {item} onclear={(state: ItemState) => void clear(item, state)} {shape} />
    {/each}
{/snippet}

<main>
    <Tabs run={page.run} bind:tab />

    {#each SOURCE_KIND.options as kind (kind)}
        {@const { cards, rows, list } = shown[kind]}
        <section hidden={tab !== kind}>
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
                <LeftOut groups={page.leftOut} />
            {/if}
        </section>
    {/each}
</main>

{#if toast !== null}
    {@const { message, ids } = toast}
    <Toast {message} onundo={ids === null ? undefined : () => void undo(ids)} />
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
