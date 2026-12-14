<!--
  @component

  The page: three tabs of what is most worth the reader's time, best first, each showing only the top of its list
-->
<script lang="ts">
    import { type ItemState, type PageItem, SOURCE_KIND, type SourceKind } from '@news/shared';
    import { goto } from '$app/navigation';
    import Closed from '#lib/page/Closed.svelte';
    import { CLOSED } from '#lib/page/closed.ts';
    import Entry from '#lib/page/Entry.svelte';
    import LeftOut from '#lib/page/LeftOut.svelte';
    import { Reading } from '#lib/page/reading.svelte.ts';
    import { onReturn } from '#lib/page/return.ts';
    import Search from '#lib/page/Search.svelte';
    import Header from '#lib/page/Header.svelte';
    import Toast from '#lib/page/Toast.svelte';
    import type { PageProps } from './$types';

    /** What a tab says once nothing is left in it. */
    const EMPTY = { read: "That's everything.", watch: 'Nothing to watch.', listen: 'Nothing to listen to.' } as const;

    let { data }: PageProps = $props();
    let tab = $state<SourceKind>('read');
    /** Whether the search shows in place of the tabs' items. */
    let searching = $state(false);
    const reading = new Reading({ loaded: () => data, onloggedout: () => void goto('/login') });

    $effect(() => onReturn(() => void comeBack()));

    /** Shows the page as it is now, from the top if its list changed while the reader was away. */
    async function comeBack(): Promise<void> {
        if (await reading.refresh()) {
            window.scrollTo(0, 0);
        }
    }
</script>

{#snippet entries(items: PageItem[], shape: 'card' | 'row' | 'line')}
    {#each items as item (item.id)}
        <Entry {item} onclear={async (state: ItemState) => reading.clear(item, state)} {shape} />
    {/each}
{/snippet}

<main>
    <Header run={reading.page.run} bind:searching bind:tab />

    {#if searching}
        <Search
            onclear={reading.clear}
            onclose={() => {
                searching = false;
            }}
            onrestore={reading.restore}
            writes={reading.writes}
        />
    {/if}

    {#each SOURCE_KIND.options as kind (kind)}
        {@const { cards, rows, list } = reading.shown[kind]}
        <div id="panel-{kind}" aria-labelledby="tab-{kind}" hidden={searching || tab !== kind} role="tabpanel">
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
                <LeftOut groups={reading.leftOut} onclear={reading.clear} />
                {#each CLOSED as { state, label } (state)}
                    <Closed
                        fetches={reading.fetches}
                        {label}
                        onrestore={reading.restore}
                        recent={reading.closed}
                        reopened={reading.reopened}
                        which={state}
                    />
                {/each}
            {/if}
        </div>
    {/each}
</main>

{#if reading.note !== null}
    <Toast message={reading.note.message} onundo={reading.note.undo ?? undefined} />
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
        columns: 2 380px;
        column-gap: 32px;
    }

    .empty {
        padding: 60px 0;
        color: var(--mut);
        font: italic var(--fs-body) var(--serif);
        text-align: center;
    }
</style>
