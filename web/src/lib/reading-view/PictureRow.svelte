<!--
  @component

  The frame of an item drawn as a row with a thumbnail: in the tabs, and on the page of what we are reading. A podcast's
  thumbnail is square, as its art is
-->
<script lang="ts">
    import type { SourceKind } from '@news/shared';
    import type { Snippet } from 'svelte';
    import Picture from './Picture.svelte';

    interface Props {
        tab: SourceKind;
        /** The item's id, by which an open of it is recorded. */
        id: string;
        link: string;
        /** The thumbnail's address, or null for an item with none. */
        image: string | null;
        /** What is said beside it. */
        children: Snippet;
        /** What makes the row swipeable, for one that is. */
        swipe?: Snippet | undefined;
    }

    let { tab, id, link, image, children, swipe }: Props = $props();
</script>

<div class="row" class:square={tab === 'listen'}>
    <div class="picture"><Picture {id} {link} src={image} /></div>
    <div>{@render children()}</div>
    {@render swipe?.()}
</div>

<style>
    .row {
        --thumb-width: 120px;
        --thumb-height: 80px;

        display: grid;
        position: relative;
        grid-template-columns: var(--thumb-width) minmax(0, 1fr);
        gap: 14px;
        align-items: center;
        margin-bottom: 1px;
        padding: 12px;
        border-radius: var(--radius-m);
        overflow-wrap: anywhere;
    }

    .square {
        --thumb-width: 80px;
    }

    /* On a phone a wide thumbnail leaves the headline too narrow a column. */
    @media (width < 500px) {
        .row {
            --thumb-width: 72px;
            --thumb-height: 72px;

            gap: 12px;
            padding: 12px 4px;
        }
    }

    /* The rule under a row, drawn apart from it so that the row's rounded corners, which shape what a swipe shows
       over it, do not curl the rule's ends. */
    .row::after {
        position: absolute;
        inset: auto 0 -1px;
        border-bottom: 1px solid var(--line);
        content: '';
        pointer-events: none;
    }

    .picture {
        overflow: hidden;
        width: var(--thumb-width);
        height: var(--thumb-height);
        border-radius: var(--radius-s);
    }
</style>
