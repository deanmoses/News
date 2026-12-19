<!--
  @component

  One item in the tabs, in one of three shapes: a card with a large image, a row with a thumbnail, or a line in the
  compact list. Swiping it, or its two buttons, clears it; a click anywhere on it opens the article. Swipe.svelte,
  in each shape, does both.
-->
<script lang="ts">
    import type { ItemState, Place, TabItem } from '@news/shared';
    import Meta from '#lib/ui/Meta.svelte';
    import Also from './Also.svelte';
    import ItemCard from './ItemCard.svelte';
    import ItemRow from './ItemRow.svelte';
    import Line from './Line.svelte';

    interface Props {
        item: TabItem;
        shape: 'card' | 'row' | 'line';
        /** Called once the item has slid away, with what the user meant. It answers whether the item was cleared. */
        onclear: (state: ItemState, place: Place) => Promise<boolean>;
    }

    let { item, shape, onclear }: Props = $props();
</script>

{#if shape === 'card'}
    <ItemCard {item} {onclear} />
{:else if shape === 'row'}
    <ItemRow {item} {onclear} />
{:else}
    <Line
        does="clear"
        id={item.id}
        link={item.link}
        onswipe={onclear}
        publishedOn={item.publishedOn}
        readBy={item.readBy}
        source={item.source}
        title={item.title}
    >
        <Also tight versions={item.also} />
        {#if item.why !== ''}<Meta block>{item.why}</Meta>{/if}
    </Line>
{/if}
