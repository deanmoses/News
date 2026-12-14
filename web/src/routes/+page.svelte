<!--
  @component

  The page: three tabs of what is most worth the reader's time, best first, each showing only the top of its list
-->
<script lang="ts">
    import type { ItemState, PageItem, SourceKind } from '@news/shared';
    import { SvelteSet } from 'svelte/reactivity';
    import { errorText } from '#lib/auth/api.ts';
    import Entry from '#lib/page/Entry.svelte';
    import LeftOut from '#lib/page/LeftOut.svelte';
    import Tabs from '#lib/page/Tabs.svelte';
    import Toast from '#lib/page/Toast.svelte';
    import { markItems, unmarkItems } from '#lib/page/api.ts';
    import { sections } from '#lib/page/sections.ts';
    import type { PageProps } from './$types';

    /** How long the toast shows. */
    const TOAST_MS = 6000;

    let { data }: PageProps = $props();
    let tab = $state<SourceKind>('read');
    /** The items cleared since the page loaded, by id. */
    const gone = new SvelteSet<string>();
    let toast = $state<{ message: string; ids: readonly string[] | null } | null>(null);
    let toastTimer: ReturnType<typeof setTimeout> | undefined;

    let live = $derived(data.items.filter((item) => item.ids.every((id) => !gone.has(id))));
    let shown = $derived(sections(live));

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

    function undoer(ids: readonly string[]): () => void {
        return () => {
            void undo(ids);
        };
    }

    function clearer(item: PageItem): (state: ItemState) => void {
        return (state) => {
            void clear(item, state);
        };
    }
</script>

<svelte:head>
    <title>Mo News</title>
</svelte:head>

<main>
    <Tabs bind:tab />

    <section hidden={tab !== 'read'}>
        {#if shown.read.cards.length === 0}
            <div class="empty">That's everything.</div>
        {:else}
            <div class="cards">
                {#each shown.read.cards as item (item.id)}
                    <Entry {item} onclear={clearer(item)} shape="card" />
                {/each}
            </div>
            {#if shown.read.rows.length > 0}
                <hr />
                {#each shown.read.rows as item (item.id)}
                    <Entry {item} onclear={clearer(item)} shape="row" />
                {/each}
            {/if}
            {#if shown.read.list.length > 0}
                <hr />
                <ul>
                    {#each shown.read.list as item (item.id)}
                        <Entry {item} onclear={clearer(item)} shape="line" />
                    {/each}
                </ul>
            {/if}
        {/if}
        <hr />
        <LeftOut groups={data.leftOut} />
    </section>

    <section hidden={tab !== 'watch'}>
        {#if shown.watch.cards.length === 0}
            <div class="empty">Nothing to watch.</div>
        {:else}
            <div class="cards">
                {#each shown.watch.cards as item (item.id)}
                    <Entry {item} onclear={clearer(item)} shape="card" />
                {/each}
            </div>
            {#if shown.watch.rows.length > 0}
                <hr />
                {#each shown.watch.rows as item (item.id)}
                    <Entry {item} onclear={clearer(item)} shape="row" />
                {/each}
            {/if}
        {/if}
    </section>

    <section hidden={tab !== 'listen'}>
        {#each shown.listen.rows as item (item.id)}
            <Entry {item} onclear={clearer(item)} shape="row" />
        {:else}
            <div class="empty">Nothing to listen to.</div>
        {/each}
    </section>
</main>

{#if toast !== null}
    <Toast message={toast.message} onundo={toast.ids === null ? undefined : undoer(toast.ids)} />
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
        font:
            italic 18px ui-serif,
            Georgia,
            serif;
        text-align: center;
    }
</style>
