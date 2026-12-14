<!--
  @component

  What was scored too low to show, collapsed, grouped by the reason it was left out. Under each item, why, or for a
  duplicate, the item that covers its story better
-->
<script lang="ts">
    import type { LeftOut } from '@news/shared';
    import { displayDate } from '#lib/dates.ts';

    interface Props {
        groups: LeftOut[];
    }

    const THIS_YEAR = new Date().getFullYear();

    let { groups }: Props = $props();
    let total = $derived(groups.reduce((sum, group) => sum + group.items.length, 0));
</script>

<details class="all">
    <summary>Left out <span class="meta">({total})</span></summary>
    {#each groups as group (group.reason)}
        <details>
            <summary>{group.reason} <span class="meta">({group.items.length})</span></summary>
            <ul>
                {#each group.items as item (item.link)}
                    <li>
                        <a href={item.link} target="_blank">{item.title}</a>
                        <span class="meta">{item.source} · {displayDate(item.publishedOn, THIS_YEAR)}</span>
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
                    </li>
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
    }

    summary {
        cursor: pointer;
    }

    .all > summary {
        font-weight: 600;
    }

    ul {
        margin: 8px 0 12px;
        padding-left: 20px;
    }

    li {
        margin: 6px 0;
        font-size: 14px;
    }

    .why {
        margin-top: 2px;
        color: var(--mut);
        font-size: 13px;
    }

    li a:hover {
        text-decoration: underline;
        text-decoration-color: var(--acc);
    }

    .meta {
        color: var(--mut);
        font-size: 12px;
        font-weight: 400;
    }
</style>
