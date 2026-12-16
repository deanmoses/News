<!--
  @component

  The reading view's header: at left the M, which links to the status page and carries a warning when all is not well,
  and at right a link to each tab and then the search button, each an icon with a tooltip. One tab alone is no choice, and is not shown
-->
<script lang="ts">
    import type { RunHealth, SourceKind } from '@news/shared';
    import { longDay } from '#lib/dates.ts';
    import Icon from '#lib/ui/Icon.svelte';
    import Logo from '#lib/Logo.svelte';
    import Segments from '#lib/ui/Segments.svelte';
    import { KINDS } from '#lib/kinds.ts';
    import { tabHref } from './place.ts';

    interface Props {
        /** The tabs with anything in them. */
        tabs: readonly SourceKind[];
        /** The tab showing; null while the search is. */
        tab: SourceKind | null;
        /** The trial the reading view is shown under, which the links keep; null for none. */
        trial: number | null;
        /** The pipeline's latest run, or null before there has been one. */
        run: RunHealth | null;
        /** Called when the reader presses the search button, which opens the search or leaves it. */
        onsearch: () => void;
    }

    let { tabs, tab, trial, run, onsearch }: Props = $props();
    let isUnwell = $derived(run !== null && run.health !== 'good');
</script>

<header>
    <Logo
        href="/status"
        label={isUnwell ? 'Something went wrong with the latest run. See the runs.' : 'See the runs'}
        title={run === null ? 'No run yet' : `Latest run: ${longDay(run.at)}`}
    >
        {#if isUnwell}
            <span class={['warning', run?.health]}><Icon name="warning" size={16} /></span>
        {/if}
    </Logo>
    <div class="right">
        {#if tabs.length > 1}
            <nav>
                <Segments>
                    {#each KINDS.filter(({ kind }) => tabs.includes(kind)) as { kind, label } (kind)}
                        <a
                            aria-current={kind === tab ? 'page' : undefined}
                            aria-label={label}
                            href={tabHref(kind, trial)}
                            onclick={(event) => {
                                // SvelteKit takes a link to where the reader is for a reload, which would fetch
                                // everything again, and fail offline.
                                if (kind === tab) {
                                    event.preventDefault();
                                }
                            }}
                            title={label}
                        >
                            <Icon name={kind} />
                        </a>
                    {/each}
                </Segments>
            </nav>
        {/if}
        <button
            class="search"
            aria-label="Search"
            aria-pressed={tab === null}
            onclick={onsearch}
            title="Search"
            type="button"
        >
            <Icon name="search" />
        </button>
    </div>
</header>

<style>
    header {
        display: flex;
        gap: 12px;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 28px;
        padding: 3px 2px;
        color: var(--mut);
    }

    /* The status page's two colours: amber for a run with some part missing, red for one that did not finish. */
    .warning {
        color: var(--warn);
    }

    .failed {
        color: var(--no);
    }

    .right {
        display: flex;
        gap: 8px;
        align-items: center;
    }

    .search {
        display: flex;
        padding: 5px 14px;
        border: 0;
        border-radius: var(--radius-s);
        background: none;
        color: var(--mut);
        cursor: pointer;
    }

    .search[aria-pressed='true'] {
        background: var(--tile);
        color: var(--fg);
    }

    @media (hover: hover) {
        .search:not([aria-pressed='true']):hover {
            background: var(--hover);
            color: var(--fg);
        }
    }
</style>
