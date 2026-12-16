<!--
  @component

  The reading view's header: at left the M, which goes to the first tab, and beside it, when all is not well, a warning that
  links to the status page; at right the tabs, unless they are elsewhere, the search button and the menu of the pages behind
  the reading view
-->
<script lang="ts">
    import type { RunHealth, SourceKind } from '@news/shared';
    import { longDay } from '#lib/dates.ts';
    import Icon from '#lib/ui/Icon.svelte';
    import IconButton from '#lib/ui/IconButton.svelte';
    import Logo from '#lib/Logo.svelte';
    import SiteMenu from '#lib/SiteMenu.svelte';
    import { tabHref } from './place.ts';
    import Tabs from './Tabs.svelte';

    interface Props {
        /** The tabs with anything in them. */
        tabs: readonly SourceKind[];
        /** Whether the tabs are shown here. */
        hasTabs: boolean;
        /** The tab showing; null while the search is. */
        tab: SourceKind | null;
        /** The trial the reading view is shown under, which the links keep; null for none. */
        trial: number | null;
        /** The pipeline's latest run, or null before there has been one. */
        run: RunHealth | null;
        /** Called when the user presses the search button, which opens the search or leaves it. */
        onsearch: () => void;
    }

    let { tabs, hasTabs, tab, trial, run, onsearch }: Props = $props();
    /** Whether the first tab is showing, which is where the M goes. */
    let isHome = $derived(tab !== null && tab === (tabs[0] ?? 'read'));
    let isUnwell = $derived(run !== null && run.health !== 'good');

    /** Takes the user to the top, when the M leads to where they are: followed, it would fetch everything again. */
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
        {#if hasTabs}
            <Tabs look="tray" {tab} {tabs} {trial} />
        {/if}
        <IconButton icon="search" label="Search" onclick={onsearch} pressed={tab === null} />
        <SiteMenu />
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
</style>
