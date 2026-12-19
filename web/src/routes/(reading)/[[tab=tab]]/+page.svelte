<!--
  @component

  A tab of the reading view: what is most worth the user's time of its kind, best first, showing only the top of the
  list, and under it the folded sections, with what was left out or closed of that kind
-->
<script lang="ts">
    import type { ItemState, TabItem } from '@news/shared';
    import { MediaQuery } from 'svelte/reactivity';
    import { newcomer } from '#lib/newcomer.svelte.ts';
    import Closed from '#lib/reading-view/Closed.svelte';
    import Blank from '#lib/reading-view/Blank.svelte';
    import { closeUp } from '#lib/reading-view/closeUp.ts';
    import { CLOSED, type Closable } from '#lib/reading-view/closed.ts';
    import { getReading } from '#lib/reading-view/context.ts';
    import Entry from '#lib/reading-view/Entry.svelte';
    import LeftOut from '#lib/reading-view/LeftOut.svelte';
    import { tabShown } from '#lib/reading-view/place.ts';
    import { onReturn } from '#lib/reading-view/return.ts';
    import { withCards } from '#lib/reading-view/sections.ts';
    import SetupNotice from '#lib/reading-view/SetupNotice.svelte';
    import Welcome from '#lib/reading-view/Welcome.svelte';
    import type { PageProps } from './$types';

    /** How often the reading view is asked for again while news is on its way: the user's first, or of what they just followed. */
    const RECHECK_MS = 3000;

    let { params }: PageProps = $props();
    const reading = getReading();
    let tab = $derived(tabShown(reading.tabs, params.tab));
    /** A phone, where cards would fill the screen. The same width as PictureRow.svelte's smaller thumbnail. */
    const phone = new MediaQuery('(width < 500px)');
    /** Whether three cards fit side by side, each at least 280px wide. */
    const wide = new MediaQuery('(width >= 928px)');
    let mostCards = $derived.by(() => {
        if (phone.current) {
            return 0;
        }
        return wide.current ? 3 : 2;
    });
    let section = $derived(withCards(reading.shown[tab], mostCards));
    let closed = $derived(CLOSED.filter(({ state }) => reading.hasClosed[state][tab]));
    let leftOut = $derived(reading.leftOut[tab]);
    /** Whether anything is to be folded away under the items. Nothing is for a user whose first news is yet to come. */
    let hasFolds = $derived(leftOut.length > 0 || closed.length > 0);
    let isWelcome = $derived(reading.view.setup === 'sources');
    let isComing = $derived(reading.view.blank === 'checking');
    /** Whether the user has yet to see any news, so that there is nothing under them to hold still. */
    let isWaiting = $derived(isWelcome || reading.view.blank !== null);

    let isMoreComing = $derived(reading.view.isComing);

    // The news shows as soon as it is there, with nothing for the user to press.
    $effect(() => {
        const recheck = isComing ? reading.refresh : reading.refreshOnceCome;
        const timer = isComing || isMoreComing ? setInterval(() => void recheck(), RECHECK_MS) : undefined;
        return () => {
            clearInterval(timer);
        };
    });

    // One who went to set up with their AI finds what came of it when they come back, however soon.
    $effect(() => (isWaiting ? onReturn(() => void reading.refresh(), { awayMs: 0 }) : undefined));

    $effect(() => {
        if (!isWelcome) {
            newcomer.arrive();
        }
    });
</script>

{#snippet entries(items: TabItem[], shape: 'card' | 'row' | 'line')}
    {#each items as item (item.id)}
        <Entry {item} onclear={async (state: ItemState) => reading.clear(item, state, 'tab')} {shape} />
    {/each}
{/snippet}

{#if isWelcome}
    <Welcome />
{:else}
    {#if reading.view.setup === 'preferences' && !isWaiting}
        <div class="setup"><SetupNotice /></div>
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
            {#if cards.length === 0 && rows.length === 0 && hasFolds}
                <div class="empty">{closed.length > 0 ? "That's everything." : 'No news made the cut today.'}</div>
            {/if}
            {#if reading.view.blank !== null}
                <Blank why={reading.view.blank} />
            {/if}
            {#if hasFolds}
                <hr />
                {#if leftOut.length > 0}
                    <LeftOut
                        groups={leftOut}
                        onclear={async (item: Closable, state: ItemState) => reading.clear(item, state, 'left out')}
                        unfolded={reading.unfolded[tab]}
                    />
                {/if}
                {#each closed as { state, label } (state)}
                    <Closed {label} {reading} {tab} which={state} />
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

    /* Always one line, however many there are. */
    .cards {
        display: grid;
        grid-auto-columns: minmax(0, 1fr);
        grid-auto-flow: column;
        gap: 20px;
    }

    ul {
        margin: 8px 0 12px;
        columns: 2 380px;
        column-gap: 32px;
    }

    .setup {
        margin: 0 0 24px;
    }

    .empty {
        padding: 60px 0;
        color: var(--mut);
        font: italic var(--fs-body) var(--serif);
        text-align: center;
    }
</style>
