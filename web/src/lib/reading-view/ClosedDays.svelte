<!--
  @component

  Items the user closed, as the reading view's two lists of them and the search both show them: under a quiet heading
  for the day each was closed, in the order given. Swiping one either way restores it, as does the button a mouse's
  hover shows.
-->
<script lang="ts">
    import type { ClosedItem } from '@news/shared';
    import { displayDate } from '#lib/dates.ts';
    import type { ClosedDay } from '#lib/reading-view/closed.ts';
    import { closeUp } from '#lib/reading-view/closeUp.ts';
    import Line from '#lib/reading-view/Line.svelte';

    interface Props {
        days: ClosedDay[];
        /** Whether the items are of every kind, as a search's are, so that each video and podcast is marked. */
        mixed?: boolean;
        /** Restores an item, answering whether it did. */
        onrestore: (item: ClosedItem) => Promise<boolean>;
    }

    let { days, mixed = false, onrestore }: Props = $props();
</script>

{#each days as { day, items } (day)}
    <h3>{displayDate(day)}</h3>
    <ul {@attach closeUp}>
        {#each items as item (item.id)}
            <Line
                does="restore"
                kind={mixed ? item.tab : undefined}
                id={item.id}
                link={item.link}
                onswipe={async () => onrestore(item)}
                publishedOn={item.publishedOn}
                readBy={item.readBy}
                source={item.source}
                title={item.title}
            />
        {/each}
    </ul>
{/each}

<style>
    /* A day's heading is quiet, so that the eye runs down the headlines. */
    h3 {
        margin: 14px 8px 2px;
        color: var(--mut);
        font-weight: 400;
        font-size: var(--fs-meta);
    }
</style>
