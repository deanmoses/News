<!--
  @component

  An item as a row with a thumbnail, as those under a tab's cards are, and on a phone the first few too. A podcast's
  thumbnail is square, as its art is
-->
<script lang="ts">
    import type { ItemState, TabItem } from '@news/shared';
    import Meta from '#lib/ui/Meta.svelte';
    import Also from './Also.svelte';
    import Headline from './Headline.svelte';
    import Picture from './Picture.svelte';
    import ReadBy from './ReadBy.svelte';
    import SourceLine from './SourceLine.svelte';
    import Swipe from './Swipe.svelte';

    interface Props {
        item: TabItem;
        /** Called once the item has slid away, with what the user meant. It answers whether the item was cleared. */
        onclear: (state: ItemState) => Promise<boolean>;
    }

    let { item, onclear }: Props = $props();
</script>

<div class="row" class:square={item.tab === 'listen'}>
    <div class="picture"><Picture link={item.link} src={item.image} /></div>
    <div>
        <SourceLine icon={item.icon} publishedOn={item.publishedOn} source={item.source} />
        <div class="headline"><Headline level={3} link={item.link} title={item.title} /></div>
        <Also versions={item.also} />
        {#if item.why !== ''}<Meta block>{item.why}</Meta>{/if}
        {#if item.readBy.length > 0}<div class="readers"><ReadBy usernames={item.readBy} /></div>{/if}
    </div>
    <Swipe does="clear" link={item.link} onswipe={onclear} shape="row" />
</div>

<style>
    .row {
        --thumb-width: 120px;
        --thumb-height: 80px;

        display: grid;
        grid-template-columns: var(--thumb-width) 1fr;
        gap: 14px;
        align-items: center;
        margin-bottom: 1px;
        padding: 12px;
        border-radius: var(--radius-m);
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

    .readers {
        margin-top: 8px;
    }

    .headline {
        margin: 2px 0 4px;
    }
</style>
