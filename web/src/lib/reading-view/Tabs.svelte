<!--
  @component

  A link to each tab, with its icon and its name: a tray in the header, or on a phone a bar along the foot of the window,
  in reach of a thumb however far down the list the user is
-->
<script lang="ts">
    import type { SourceKind } from '@news/shared';
    import { KINDS } from '#lib/kinds.ts';
    import Icon from '#lib/ui/Icon.svelte';
    import Segments from '#lib/ui/Segments.svelte';
    import { tabHref } from './place.ts';

    interface Props {
        /** The tabs with anything in them. */
        tabs: readonly SourceKind[];
        /** The tab showing; null while the search is. */
        tab: SourceKind | null;
        /** The trial the reading view is shown under, which the links keep; null for none. */
        trial: number | null;
        look: 'tray' | 'bar';
    }

    let { tabs, tab, trial, look }: Props = $props();
</script>

{#snippet links()}
    {#each KINDS.filter(({ kind }) => tabs.includes(kind)) as { kind, label } (kind)}
        <a
            aria-current={kind === tab ? 'page' : undefined}
            href={tabHref(kind, trial)}
            onclick={(event) => {
                // SvelteKit takes a link to where the user is for a reload, which would fetch everything again, and
                // fail offline.
                if (kind === tab) {
                    event.preventDefault();
                }
            }}
        >
            <Icon name={kind} />
            {label}
        </a>
    {/each}
{/snippet}

<nav class={look} aria-label="Tabs">
    {#if look === 'tray'}
        <Segments>{@render links()}</Segments>
    {:else}
        {@render links()}
    {/if}
</nav>

<style>
    a {
        gap: 7px;
        align-items: center;
    }

    /* Over the list, which scrolls under it. */
    .bar {
        position: fixed;
        right: 0;
        bottom: 0;
        left: 0;
        z-index: 1;
        display: flex;
        padding-bottom: env(safe-area-inset-bottom);
        border-top: 1px solid var(--line);
        background: var(--card);
    }

    .bar a {
        display: flex;
        flex: 1;
        flex-direction: column;
        gap: 1px;
        justify-content: center;
        height: 54px;
        color: var(--mut);
        font-size: var(--fs-meta);
        line-height: 1.3;
    }

    .bar a[aria-current='page'] {
        color: var(--acc);
        font-weight: 600;
    }
</style>
