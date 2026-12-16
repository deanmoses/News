<!--
  @component

  A tab of the reading view: what is most worth the reader's time of its kind, best first, showing only the top of the
  list. The first tab there is has the folded sections under it
-->
<script lang="ts">
    import type { ItemState, TabItem } from '@news/shared';
    import Closed from '#lib/reading-view/Closed.svelte';
    import { closeUp } from '#lib/reading-view/closeUp.ts';
    import { CLOSED } from '#lib/reading-view/closed.ts';
    import { getReading } from '#lib/reading-view/context.ts';
    import Entry from '#lib/reading-view/Entry.svelte';
    import LeftOut from '#lib/reading-view/LeftOut.svelte';
    import { tabShown } from '#lib/reading-view/place.ts';
    import type { PageProps } from './$types';

    let { params }: PageProps = $props();
    const reading = getReading();
    let tab = $derived(tabShown(reading.tabs, params.tab));
    let section = $derived(reading.shown[tab]);
</script>

{#snippet entries(items: TabItem[], shape: 'card' | 'row' | 'line')}
    {#each items as item (item.id)}
        <Entry {item} onclear={async (state: ItemState) => reading.clear(item, state)} {shape} />
    {/each}
{/snippet}

{#if reading.view.setup === 'sources'}
    <div class="empty"><a href="/assistant">Connect an AI</a> to choose your sources.</div>
{:else}
    {#if reading.view.setup === 'preferences'}
        <p class="setup">
            Finish setting up: <a href="/assistant">tell your AI</a> what you like, and you’ll get better picks.
        </p>
    {/if}
    <!-- Drawn afresh for each tab, so that nothing slides from its place in one to its place in another. -->
    {#key tab}
        {@const { cards, rows, list } = section}
        <div {@attach closeUp}>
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
                <div class="empty">That's everything.</div>
            {/if}
            {#if tab === reading.tabs[0]}
                <hr />
                <LeftOut groups={reading.leftOut} onclear={reading.clear} unfolded={reading.unfolded} />
                {#each CLOSED as { state, label } (state)}
                    <Closed {label} {reading} which={state} />
                {/each}
            {/if}
        </div>
    {/key}
{/if}

<style>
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

    .setup {
        margin: 1em 0 24px;
        color: var(--mut);
        font-size: var(--fs-text);
    }

    .setup a,
    .empty a {
        color: var(--fg);
        text-decoration: underline;
    }

    .empty {
        padding: 60px 0;
        color: var(--mut);
        font: italic var(--fs-body) var(--serif);
        text-align: center;
    }
</style>
