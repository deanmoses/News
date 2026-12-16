<!--
  @component

  The reading view's header: at left the M, which goes to the first tab, and beside it, when all is not well, a warning that
  links to the status page; at right a link to each tab, the search button and a gear that leads to the pages behind the
  reading view, each an icon with a tooltip. One tab alone is no choice, and is not shown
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
    /** Whether the first tab is showing, which is where the M goes. */
    let isHome = $derived(tab !== null && tab === (tabs[0] ?? 'read'));
    let isUnwell = $derived(run !== null && run.health !== 'good');

    /** Takes the reader to the top, when the M leads to where they are: followed, it would fetch everything again. */
    function goHome(event: MouseEvent): void {
        if (!isHome) {
            return;
        }
        event.preventDefault();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
</script>

<header>
    <div class="left">
        <Logo href={tabHref('read', trial)} label="Home" onclick={goHome} title="Home" />
        {#if run !== null && isUnwell}
            <a
                class={['warning', run.health]}
                aria-label="Something went wrong with the latest check for new articles"
                href="/status"
                title="Something went wrong with the latest check, {longDay(run.at)}"
            >
                <Icon name="warning" size={16} />
            </a>
        {/if}
    </div>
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
            class="tool"
            aria-label="Search"
            aria-pressed={tab === null}
            onclick={onsearch}
            title="Search"
            type="button"
        >
            <Icon name="search" />
        </button>
        <a class="tool" aria-label="Settings" href="/sources" title="Settings">
            <Icon name="settings" />
        </a>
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
        display: flex;
        align-items: center;
        justify-content: center;
        min-width: 32px;
        min-height: 44px;
        color: var(--warn);
    }

    .failed {
        color: var(--no);
    }

    .left {
        display: flex;
        align-items: center;
    }

    .right {
        display: flex;
        gap: 8px;
        align-items: center;
    }

    .tool {
        display: flex;
        padding: 5px 14px;
        border: 0;
        border-radius: var(--radius-s);
        background: none;
        color: var(--mut);
        cursor: pointer;
    }

    .tool[aria-pressed='true'] {
        background: var(--tile);
        color: var(--fg);
    }

    @media (hover: hover) {
        .tool:not([aria-pressed='true']):hover {
            background: var(--hover);
            color: var(--fg);
        }
    }

    /* Three tabs, the search, the gear and the warning fill a small iPhone to within 3px at these sizes. */
    @media (width < 420px) {
        header {
            gap: 4px;
        }

        .right {
            gap: 2px;
        }

        .tool {
            padding-inline: 10px;
        }
    }
</style>
