<!--
  @component

  An item as a row with a thumbnail, as those under a tab's cards are, and on a phone the first few too
-->
<script lang="ts">
    import type { ItemState, Place, TabItem } from '@news/shared';
    import Meta from '#lib/ui/Meta.svelte';
    import Also from './Also.svelte';
    import Headline from './Headline.svelte';
    import PictureRow from './PictureRow.svelte';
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

<PictureRow image={item.image} id={item.id} link={item.link} tab={item.tab}>
    <SourceLine icon={item.icon} publishedOn={item.publishedOn} source={item.source} />
    <div class="headline"><Headline level={3} id={item.id} link={item.link} title={item.title} /></div>
    <Also versions={item.also} />
    {#if item.why !== ''}<Meta block>{item.why}</Meta>{/if}
    {#if item.readBy.length > 0}<div class="readers"><ReadBy usernames={item.readBy} /></div>{/if}
    {#snippet swipe()}
        <Swipe does="clear" id={item.id} link={item.link} onswipe={onclear} shape="row" />
    {/snippet}
</PictureRow>

<style>
    .readers {
        margin-top: 8px;
    }

    .headline {
        margin: 2px 0 4px;
    }
</style>
