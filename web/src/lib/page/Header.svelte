<!--
  @component

  The page's header: at left the M, which links to the status page and carries a warning when all is not well, and at
  right the three tabs and then the search button, each an icon with a tooltip
-->
<script lang="ts">
    import type { RunHealth, SourceKind } from '@news/shared';
    import { longDay } from '#lib/dates.ts';
    import Icon from '#lib/Icon.svelte';

    interface Props {
        /** The tab showing. */
        tab: SourceKind;
        /** The pipeline's latest run, or null before there has been one. */
        run: RunHealth | null;
        /** Whether the search is showing in place of the tabs' items. Choosing a tab leaves it. */
        searching: boolean;
    }

    const TABS = [
        { tab: 'read', label: 'Articles' },
        { tab: 'watch', label: 'Videos' },
        { tab: 'listen', label: 'Podcasts' },
    ] as const;
    let { tab = $bindable(), run, searching = $bindable() }: Props = $props();
    let isUnwell = $derived(run !== null && run.health !== 'good');
</script>

<header>
    <a
        aria-label={isUnwell ? 'Something went wrong with the latest run. See the runs.' : 'See the runs'}
        href="/status"
        title={run === null ? 'No run yet' : `Latest run: ${longDay(new Date(run.at))}`}
    >
        <img class="logo" alt="" src="/favicon.svg" />
        {#if isUnwell}
            <span class={['warning', run?.health]}><Icon name="warning" size={16} /></span>
        {/if}
    </a>
    <div class="right">
        <div class="tabs" role="tablist">
            {#each TABS as choice (choice.tab)}
                <button
                    id="tab-{choice.tab}"
                    aria-controls="panel-{choice.tab}"
                    aria-label={choice.label}
                    aria-selected={!searching && tab === choice.tab}
                    onclick={() => {
                        tab = choice.tab;
                        searching = false;
                    }}
                    role="tab"
                    title={choice.label}
                    type="button"
                >
                    <Icon name={choice.tab} />
                </button>
            {/each}
        </div>
        <button
            class="search"
            aria-label="Search"
            aria-pressed={searching}
            onclick={() => {
                searching = !searching;
            }}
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

    .logo {
        display: block;
        width: 40px;
        height: 40px;
    }

    /* Large enough to hit with a thumb, which the M alone is not. */
    a {
        display: flex;
        gap: 8px;
        align-items: center;
        min-width: 44px;
        min-height: 44px;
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

    .search[aria-pressed='true'] {
        background: var(--tile);
        color: var(--fg);
    }

    .tabs {
        display: flex;
        gap: 4px;
        padding: 3px;
        border-radius: var(--radius-m);
        background: var(--tile);
    }

    button {
        display: flex;
        padding: 5px 14px;
        border: 0;
        border-radius: var(--radius-s);
        background: none;
        color: var(--mut);
        cursor: pointer;
    }

    [aria-selected='true'] {
        background: var(--card);
        box-shadow: 0 1px 2px rgb(0 0 0 / 15%);
        color: var(--fg);
    }
</style>
