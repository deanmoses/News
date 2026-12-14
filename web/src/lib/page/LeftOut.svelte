<!--
  @component

  What was scored too low to show, collapsed, grouped by the reason it was left out. Under each item, why, or for a
  duplicate, the item that covers its story better. An item swipes away as one on the page does: right for read, left
  for won't read.
-->
<script lang="ts">
    import type { ItemState, LeftOut } from '@news/shared';
    import type { Closable } from '#lib/page/closed.ts';
    import Line from '#lib/page/Line.svelte';

    interface Props {
        groups: LeftOut[];
        /** Called once an item has slid away, with what the reader meant. It answers whether the item was closed. */
        onclear: (item: Closable, state: ItemState) => Promise<boolean>;
    }

    let { groups, onclear }: Props = $props();
    let total = $derived(groups.reduce((sum, group) => sum + group.items.length, 0));
</script>

<details class="all">
    <summary>Left out <span class="meta">({total})</span></summary>
    {#each groups as group (group.reason)}
        <details>
            <summary>{group.reason} <span class="meta">({group.items.length})</span></summary>
            <ul>
                {#each group.items as item (item.link)}
                    <Line
                        does="clear"
                        link={item.link}
                        onswipe={async (state: ItemState) => onclear({ ...item, ids: [item.id] }, state)}
                        publishedOn={item.publishedOn}
                        source={item.source}
                        title={item.title}
                    >
                        {#if item.duplicateOf !== null}
                            <div class="why">
                                Same story as <a href={item.duplicateOf.link} target="_blank">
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
</details>

<style>
    details {
        padding: 4px 0 4px 16px;
    }

    .all {
        padding: 8px 0;
        border-bottom: 1px solid var(--line);

        /* An item slid aside by a swipe must not widen the page. */
        overflow-x: clip;
    }

    summary {
        cursor: pointer;
    }

    .all > summary {
        font-weight: 600;
    }

    ul {
        margin: 4px 0 8px;
        padding-left: 0;
        list-style: none;
    }

    .why {
        margin-top: 2px;
        color: var(--mut);
        font-size: 13px;
    }

    .why a:hover {
        text-decoration: underline;
        text-decoration-color: var(--acc);
    }

    .meta {
        color: var(--mut);
        font-size: 12px;
        font-weight: 400;
    }
</style>
