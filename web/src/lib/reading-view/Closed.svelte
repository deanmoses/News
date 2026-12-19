<!--
  @component

  One of the two lists of what the user closed in a tab, what they read or what they would not, collapsed: the latest first,
  with a quiet heading for each day. It is fetched when first opened, a hundred at a time. Swiping an item either way
  restores it, as does the button a mouse's hover shows.
-->
<script lang="ts">
    import type { ItemState, SourceKind } from '@news/shared';
    import Fold from '#lib/reading-view/Fold.svelte';
    import ClosedDays from '#lib/reading-view/ClosedDays.svelte';
    import type { Reading } from '#lib/reading-view/reading.svelte.ts';

    interface Props {
        /** What holds the list, fetches it and restores an item of it. */
        reading: Reading;
        /** Which list this is. */
        which: ItemState;
        /** The tab it is under, whose kind alone it lists. */
        tab: SourceKind;
        label: string;
    }

    let { reading, which, tab, label }: Props = $props();
    let list = $derived(reading.lists[which][tab]);
    let days = $derived(reading.days[which][tab]);
</script>

<Fold
    {label}
    onopen={() => {
        reading.openClosed(which, tab);
    }}
    place="closed"
    unfolded={reading.unfolded[tab]}
>
    <ClosedDays {days} onrestore={reading.restore} />
    {#if list.problem !== null}
        <p>Couldn't load these: {list.problem}</p>
    {:else if list.loading && list.items === null}
        <p>Loading…</p>
    {:else if list.items !== null && days.length === 0}
        <p>Nothing here yet.</p>
    {/if}
    {#if list.next !== null}
        <button
            class="more"
            disabled={list.loading}
            onclick={() => {
                reading.moreClosed(which, tab);
            }}
            type="button"
        >
            More
        </button>
    {/if}
</Fold>

<style>
    p {
        margin: 8px 16px;
        color: var(--mut);
        font-size: var(--fs-meta);
    }

    .more {
        margin: 4px 16px 8px;
        padding: 6px 0;
        border: 0;
        background: none;
        color: var(--mut);
        font: inherit;
        font-size: var(--fs-text);
        cursor: pointer;
    }

    @media (hover: hover) {
        .more:hover:enabled {
            color: var(--fg);
            text-decoration: underline;
        }
    }
</style>
