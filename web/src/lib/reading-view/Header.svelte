<!--
  @component

  The reading view's header: at left the M, which links to the status page and carries a warning when all is not well,
  and at right the tabs and then the search button, each an icon with a tooltip. One tab alone is no choice, and is not shown
-->
<script lang="ts">
    import type { RunHealth, SourceKind } from '@news/shared';
    import { longDay } from '#lib/dates.ts';
    import Icon from '#lib/ui/Icon.svelte';
    import Logo from '#lib/Logo.svelte';
    import Segments from '#lib/ui/Segments.svelte';
    import { KINDS } from '#lib/kinds.ts';

    interface Props {
        /** The tabs with anything in them. */
        kinds: readonly SourceKind[];
        /** The tab showing. */
        tab: SourceKind;
        /** The pipeline's latest run, or null before there has been one. */
        run: RunHealth | null;
        /** Whether the search is showing in place of the tabs' items. Choosing a tab leaves it. */
        searching: boolean;
        /** Called with the tab the reader chose. */
        ontab: (tab: SourceKind) => void;
        /** Called when the reader presses the search button, which opens the search or leaves it. */
        onsearch: () => void;
    }

    let { kinds, tab, run, searching, ontab, onsearch }: Props = $props();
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
        {#if kinds.length > 1}
            <Segments role="tablist">
                {#each KINDS.filter(({ kind }) => kinds.includes(kind)) as choice (choice.kind)}
                    <button
                        id="tab-{choice.kind}"
                        aria-controls="panel-{choice.kind}"
                        aria-label={choice.label}
                        aria-selected={!searching && tab === choice.kind}
                        onclick={() => {
                            ontab(choice.kind);
                        }}
                        role="tab"
                        title={choice.label}
                        type="button"
                    >
                        <Icon name={choice.kind} />
                    </button>
                {/each}
            </Segments>
        {/if}
        <button
            class="search"
            aria-label="Search"
            aria-pressed={searching}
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
