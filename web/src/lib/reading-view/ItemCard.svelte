<!--
  @component

  An item as a card with a large image, as the first few of a tab are on anything wider than a phone
-->
<script lang="ts">
    import type { ItemState, Place, TabItem } from '@news/shared';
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
        onclear: (state: ItemState, place: Place) => Promise<boolean>;
    }

    let { item, onclear }: Props = $props();
</script>

<div class="card">
    <div class="picture">
        <Picture id={item.id} link={item.link} src={item.image} />
        <div class="readers"><ReadBy usernames={item.readBy} /></div>
    </div>
    <div class="pad">
        <SourceLine icon={item.icon} publishedOn={item.publishedOn} source={item.source} />
        <div class="headline"><Headline level={2} id={item.id} link={item.link} title={item.title} /></div>
        <Also versions={item.also} />
        <p>{item.summary}</p>
        {#if item.why !== ''}<Meta block>{item.why}</Meta>{/if}
    </div>
    <Swipe does="clear" id={item.id} link={item.link} onswipe={onclear} shape="card" />
</div>

<style>
    .card {
        display: flex;
        flex-direction: column;
        overflow: hidden;
        border: 1px solid var(--line);
        border-radius: var(--radius-l);
        background: var(--card);
        overflow-wrap: anywhere;
    }

    .picture {
        position: relative;
        overflow: hidden;
        width: 100%;
        aspect-ratio: 16 / 9;
    }

    .pad {
        display: flex;
        flex: 1;
        flex-direction: column;
        padding: 14px 16px 12px;
    }

    /* Over the picture, whose link is still what a click there opens. */
    .readers {
        position: absolute;
        bottom: 10px;
        left: 10px;
        pointer-events: none;
    }

    .headline {
        margin: 6px 0 8px;
    }

    /* A long summary stops at four lines, so that the cards of a row end nearer the same height. */
    p {
        display: -webkit-box;
        flex: none;
        overflow: hidden;
        margin-bottom: 8px;
        font-size: var(--fs-text);
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 4;
        line-clamp: 4;
    }
</style>
