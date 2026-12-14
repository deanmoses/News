<!--
  @component

  The page's header: at left the M, which links to the status page and carries a warning when all is not well, and at
  right the three tabs and then the search button, each an icon with a tooltip
-->
<script lang="ts">
    import type { RunHealth, SourceKind } from '@news/shared';
    import { longDay } from '#lib/dates.ts';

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
    let isUnwell = $derived(run !== null && !run.healthy);
</script>

<header>
    <a
        aria-label={isUnwell ? 'Something went wrong with the latest run. See the runs.' : 'See the runs'}
        href="/status"
        title={run === null ? 'No run yet' : `Latest run: ${longDay(new Date(run.at))}`}
    >
        <img class="logo" alt="" src="/favicon.svg" />
        {#if isUnwell}
            <svg class="warning" viewBox="0 0 24 24">
                <path d="M12 3.5 2.5 20h19z" />
                <path d="M12 10v4.5M12 17.4v.1" />
            </svg>
        {/if}
    </a>
    <div class="right">
        <div class="tabs" role="tablist">
            {#each TABS as choice (choice.tab)}
                <button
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
                    <svg viewBox="0 0 24 24">
                        {#if choice.tab === 'read'}
                            <path d="M5 6h14M5 10h14M5 14h14M5 18h9" />
                        {:else if choice.tab === 'watch'}
                            <rect height="13" rx="4" width="19" x="2.5" y="5.5" />
                            <path class="fill" d="M10 9.2v5.6l5-2.8z" />
                        {:else}
                            <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
                            <rect height="6.5" rx="1.8" width="4.5" x="3" y="14" />
                            <rect height="6.5" rx="1.8" width="4.5" x="16.5" y="14" />
                        {/if}
                    </svg>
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
            <svg viewBox="0 0 24 24">
                <circle cx="10.5" cy="10.5" r="6.5" />
                <path d="m15.5 15.5 5 5" />
            </svg>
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

    .warning {
        width: 16px;
        height: 16px;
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
        border-radius: 9px;
        background: var(--tile);
    }

    button {
        display: flex;
        padding: 5px 14px;
        border: 0;
        border-radius: 7px;
        background: none;
        color: var(--mut);
        cursor: pointer;
    }

    [aria-selected='true'] {
        background: var(--card);
        box-shadow: 0 1px 2px rgb(0 0 0 / 15%);
        color: var(--fg);
    }

    svg {
        display: block;
        width: 20px;
        height: 20px;
        fill: none;
        stroke: currentcolor;
        stroke-linecap: round;
        stroke-linejoin: round;
        stroke-width: 1.7;
    }

    svg .fill {
        fill: currentcolor;
        stroke-width: 1;
    }
</style>
