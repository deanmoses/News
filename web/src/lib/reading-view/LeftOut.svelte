<!--
  @component

  What was left out and not closed, grouped by reason: what never made the cut, and what aged out. Under each item left
  out, why, or for a duplicate, the item that covers the same news better. Under the tabs it and its groups start folded;
  the search, which shows what it found the same way, starts them open. An item swipes away as one in the tabs does.
-->
<script lang="ts">
    import { onMount } from 'svelte';
    import { afterPaint } from '#lib/afterPaint.ts';
    import { opening } from './opening.ts';
    import type { ItemState, LeftOut, Place } from '@news/shared';
    import type { Closable } from '#lib/reading-view/closed.ts';
    import { closeUp } from '#lib/reading-view/closeUp.ts';
    import Fold from '#lib/reading-view/Fold.svelte';
    import Line from '#lib/reading-view/Line.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Summary from '#lib/ui/Summary.svelte';

    interface Props {
        groups: LeftOut[];
        /**
         * The labels of the sections that are unfolded, which this keeps its own and its groups' in. Without it, all
         * of them start unfolded.
         */
        unfolded?: Set<string> | undefined;
        /** Whether the items are of every kind, as a search's are, so that each video and podcast is marked. */
        mixed?: boolean;
        /**
         * Called once an item has slid away, with what the user meant and where the item is. It answers whether the item
         * was closed.
         */
        onclear: (item: Closable, state: ItemState, place: Place) => Promise<boolean>;
    }

    let { groups, unfolded, mixed = false, onclear }: Props = $props();

    /**
     * Whether to draw the rows of the groups that are folded. There are hundreds, and nobody sees them yet, so they wait
     * until what is above them is on screen. They are then drawn unasked, for the browser's own search of the page.
     */
    let drawsFolded = $state(false);

    onMount(() => {
        afterPaint(() => {
            // After whatever else was waiting for the same frame, the measuring of it among them.
            setTimeout(() => {
                drawsFolded = true;
            }, 0);
        });
    });
</script>

<Fold label="Left out" place="left out" {unfolded}>
    {#each groups as group (group.reason)}
        <details
            open={unfolded?.has(group.reason) ?? true}
            ontoggle={(event) => {
                if (event.currentTarget.open) {
                    unfolded?.add(group.reason);
                } else {
                    unfolded?.delete(group.reason);
                }
            }}
        >
            <Summary>{group.reason} <Meta>({group.items.length})</Meta></Summary>
            <ul {@attach closeUp}>
                {#each drawsFolded || (unfolded?.has(group.reason) ?? true) ? group.items : [] as item (item.id)}
                    <Line
                        does="clear"
                        kind={mixed ? item.tab : undefined}
                        id={item.id}
                        link={item.link}
                        onswipe={async (state: ItemState, place: Place) => onclear(item, state, place)}
                        publishedOn={item.publishedOn}
                        readBy={item.readBy}
                        source={item.source}
                        title={item.title}
                    >
                        {#if item.duplicateOf !== null}
                            <div class="why">
                                <Meta block>
                                    Same story as <a {...opening(item.duplicateOf.id, item.duplicateOf.link)}>
                                        {item.duplicateOf.title}
                                    </a>
                                    {item.duplicateOf.source}
                                </Meta>
                            </div>
                        {:else if item.why !== ''}
                            <div class="why"><Meta block>{item.why}</Meta></div>
                        {/if}
                    </Line>
                {/each}
            </ul>
        </details>
    {/each}
</Fold>

<style>
    details {
        padding-left: 16px;
    }

    ul {
        margin: 4px 0 8px;
    }

    .why {
        margin-top: 2px;
    }

    @media (hover: hover) {
        .why a:hover {
            text-decoration: underline;
            text-decoration-color: var(--acc);
        }
    }
</style>
