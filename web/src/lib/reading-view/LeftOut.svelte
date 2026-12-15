<!--
  @component

  What was left out and not closed, grouped by reason: what never made the cut, and what aged out. Under each item left
  out, why, or for a duplicate, the item that covers its story better. Under the tabs it and its groups start folded;
  the search, which shows what it found the same way, starts them open. An item swipes away as one in the tabs does.
-->
<script lang="ts">
    import { opening } from './opening.ts';
    import type { ItemState, LeftOut } from '@news/shared';
    import type { Closable } from '#lib/reading-view/closed.ts';
    import { closeUp } from '#lib/reading-view/closeUp.ts';
    import Fold from '#lib/reading-view/Fold.svelte';
    import Line from '#lib/reading-view/Line.svelte';

    interface Props {
        groups: LeftOut[];
        /** Whether it and its groups start unfolded. */
        open?: boolean | undefined;
        /** Called once an item has slid away, with what the reader meant. It answers whether the item was closed. */
        onclear: (item: Closable, state: ItemState) => Promise<boolean>;
    }

    let { groups, open = false, onclear }: Props = $props();
</script>

<Fold label="Left out" {open}>
    {#each groups as group (group.reason)}
        <details {open}>
            <summary>{group.reason} <span class="meta">({group.items.length})</span></summary>
            <ul {@attach closeUp}>
                {#each group.items as item (item.id)}
                    <Line
                        does="clear"
                        link={item.link}
                        onswipe={async (state: ItemState) => onclear(item, state)}
                        publishedOn={item.publishedOn}
                        source={item.source}
                        title={item.title}
                    >
                        {#if item.duplicateOf !== null}
                            <div class="why">
                                Same story as <a {...opening(item.duplicateOf.link)}>
                                    {item.duplicateOf.title}
                                </a>
                                <span class="meta">{item.duplicateOf.source}</span>
                            </div>
                        {:else if item.why !== ''}
                            <div class="why">{item.why}</div>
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

    /* Tall enough to hit with a thumb. */
    summary {
        min-height: 44px;
    }

    ul {
        margin: 4px 0 8px;
    }

    .why {
        margin-top: 2px;
        color: var(--mut);
        font-size: var(--fs-meta);
    }

    .why a:hover {
        text-decoration: underline;
        text-decoration-color: var(--acc);
    }

    .meta {
        color: var(--mut);
        font-size: var(--fs-meta);
        font-weight: 400;
    }
</style>
