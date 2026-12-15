<!--
  @component

  The reading view: a tab for each kind of item there is, of what is most worth the reader's time, best first, each
  showing only the top of its list
-->
<script lang="ts">
    import type { ItemState, TabItem, SourceKind } from '@news/shared';
    import { afterNavigate, goto } from '$app/navigation';
    import { page } from '$app/state';
    import Closed from '#lib/reading-view/Closed.svelte';
    import { closeUp } from '#lib/reading-view/closeUp.ts';
    import { CLOSED } from '#lib/reading-view/closed.ts';
    import Entry from '#lib/reading-view/Entry.svelte';
    import { acceptTrial, loadTrialReadingView, rejectTrial } from '#lib/reading-view/api.ts';
    import LeftOut from '#lib/reading-view/LeftOut.svelte';
    import { type Place, hrefOf, placeOf } from '#lib/reading-view/place.ts';
    import { Reading, SERVER } from '#lib/reading-view/reading.svelte.ts';
    import { onReturn } from '#lib/reading-view/return.ts';
    import Search from '#lib/reading-view/Search.svelte';
    import Header from '#lib/reading-view/Header.svelte';
    import Toast from '#lib/reading-view/Toast.svelte';
    import TrialBar from '#lib/reading-view/TrialBar.svelte';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
    /** How long the reader has to stop typing before the address takes what the search box holds. */
    const ADDRESS_MS = 300;

    /** Whether the trial has been accepted or rejected here, so that the reading view is again the reader's own. */
    let isDecided = $state(false);
    /** Whether the trial's bar has done its work. */
    let isBarDone = $state(false);

    /**
     * Where the reader is, which the address holds: the browser's Back and a reload both go by it. A step of the
     * browser's history from before the trial was decided still names it, and is no longer a preview.
     */
    let place = $derived({ ...placeOf(page.url), ...(isDecided ? { trial: null } : {}) });
    /** Whether the search shows in place of the tabs' items. */
    let searching = $derived(place.query !== null);
    const reading = new Reading({
        loaded: () => data,
        onloggedout: () => void goto('/login'),
        // Under a trial the reading view is asked for as the trial has it, each time it is asked for again, until the
        // trial is decided.
        server: {
            ...SERVER,
            loadReadingView: async () =>
                data.preview === null || data.preview === 'gone' || isDecided
                    ? SERVER.loadReadingView()
                    : loadTrialReadingView(),
        },
    });
    /** The tabs there are: those with anything in them, or the articles when none has. */
    let kinds = $derived<SourceKind[]>(reading.kinds.length > 0 ? reading.kinds : ['read']);
    /** The tab the reading view starts at, which has the folded sections under it: the articles while there are any. */
    let first = $derived(kinds[0] ?? 'read');
    /** The tab showing: the one the address names, or the first when nothing is in that one. */
    let tab = $derived(kinds.includes(place.tab) ? place.tab : first);
    /**
     * Whether the reading view made this step of the browser's history on top of another of its own, which Back returns
     * to.
     */
    let isStep = $derived(page.state.isStep === true);
    /** The tab to show once the browser has gone back out of the search. */
    let tabAfterBack: SourceKind | null = null;
    let addressTimer: ReturnType<typeof setTimeout> | undefined;

    // The search box follows the address wherever the reader did not type it: on Back and Forward, on a reload, and
    // on leaving the search, which empties it. What they type is already in the box, and is on its way to the address.
    afterNavigate(({ type, to }) => {
        clearTimeout(addressTimer);
        const query = to === null ? null : placeOf(to.url).query;
        if (type !== 'goto' || query === null) {
            reading.seek(query ?? '');
        }
        if (tabAfterBack === null) {
            return;
        }
        const next = tabAfterBack;
        tabAfterBack = null;
        showTab(next);
    });

    /**
     * Goes to a place in the reading view, without moving what is on screen: as a new step of the browser's history,
     * which Back undoes, or in place of the current one, which stays the step or not that it was.
     */
    function go(to: Place, how: 'step' | 'replace'): void {
        clearTimeout(addressTimer);
        void goto(hrefOf(to), {
            replace: how === 'replace',
            reset: false,
            state: how === 'step' || isStep ? { isStep: true } : {},
            persistState: true,
        });
    }

    /**
     * Shows a tab, which leaves the search. The first tab is where the reading view starts, so leaving it for another
     * is a step that Back undoes, and choosing it again goes back. Going between the other two is no step: Back from
     * either is the first.
     */
    function showTab(next: SourceKind): void {
        if (searching && isStep) {
            // Out of the search first, to the tab it was opened from, and on from there.
            tabAfterBack = next === tab ? null : next;
            history.back();
        } else if (searching) {
            go({ ...place, tab: next, query: null }, 'replace');
        } else if (next === tab) {
            // Already showing.
        } else if (tab === first) {
            go({ ...place, tab: next, query: null }, 'step');
        } else if (next === first && isStep) {
            // Back may be another tab, if the first one was empty when the reader left it.
            tabAfterBack = next;
            history.back();
        } else {
            go({ ...place, tab: next, query: null }, 'replace');
        }
    }

    /** Opens the search, as a step that Back undoes. */
    function openSearch(): void {
        go({ ...place, query: '' }, 'step');
    }

    /** Leaves the search for the tab it was opened from. */
    function leaveSearch(): void {
        clearTimeout(addressTimer);
        if (isStep) {
            history.back();
        } else {
            go({ ...place, query: null }, 'replace');
        }
    }

    /** Takes what the reader typed: it is searched for, and the address holds it once they pause. */
    function typed(query: string): void {
        reading.seek(query);
        clearTimeout(addressTimer);
        addressTimer = setTimeout(() => {
            go({ ...place, query }, 'replace');
        }, ADDRESS_MS);
    }

    /**
     * Accepts the trial. What is showing is already what the trial's scores make of it, so it stays as it is, and is
     * only brought up to date behind the reader's back.
     */
    async function accept(): Promise<void> {
        await acceptTrial();
        isDecided = true;
        isBarDone = true;
        go(place, 'replace');
        reading.say('Your new preferences are saved');
        void reading.refresh();
    }

    /** Rejects the trial, and puts the reading view as it is in the place of the trial's. */
    async function reject(): Promise<void> {
        await rejectTrial();
        isDecided = true;
        const trials = reading.view;
        const isChanged = await reading.refresh();
        if (reading.view === trials) {
            // It could not be fetched, and the trial's must not pass for it.
            location.assign('/');
            return;
        }
        isBarDone = true;
        go(place, 'replace');
        if (isChanged) {
            window.scrollTo(0, 0);
        }
    }

    $effect(() => onReturn(() => void comeBack()));

    /** Shows the reading view as it is now, from the top if its list changed while the reader was away. */
    async function comeBack(): Promise<void> {
        if (await reading.refresh()) {
            window.scrollTo(0, 0);
        }
    }
</script>

<!-- Every page names itself: a title stays in the browser after its page is left, until another is set. -->
<svelte:head><title>Mo News</title></svelte:head>

{#snippet entries(items: TabItem[], shape: 'card' | 'row' | 'line')}
    {#each items as item (item.id)}
        <Entry {item} onclear={async (state: ItemState) => reading.clear(item, state)} {shape} />
    {/each}
{/snippet}

{#if data.preview !== null && !isBarDone}
    <TrialBar onaccept={accept} onreject={reject} preview={data.preview} />
{/if}

<main {@attach closeUp}>
    <Header
        {kinds}
        onsearch={searching ? leaveSearch : openSearch}
        ontab={showTab}
        run={reading.view.run}
        {searching}
        {tab}
    />

    {#if searching}
        <Search onclose={leaveSearch} ontype={typed} {reading} />
    {/if}

    {#if !searching && reading.view.setup === 'sources'}
        <div class="empty"><a href="/assistant">Connect an AI</a> to choose your sources.</div>
    {:else if !searching && reading.view.setup === 'preferences'}
        <p class="setup">
            Finish setting up: <a href="/assistant">tell your AI</a> what you like, and you’ll get better picks.
        </p>
    {/if}

    {#each reading.view.setup === 'sources' ? [] : kinds as kind (kind)}
        {@const { cards, rows, list } = reading.shown[kind]}
        <div
            id="panel-{kind}"
            aria-labelledby={kinds.length > 1 ? `tab-${kind}` : undefined}
            hidden={searching || tab !== kind}
            role={kinds.length > 1 ? 'tabpanel' : undefined}
            {@attach closeUp}
        >
            {#if cards.length > 0}
                <div class="cards">{@render entries(cards, 'card')}</div>
                {#if rows.length > 0}<hr />{/if}
            {/if}
            {@render entries(rows, 'row')}
            {#if list.length > 0}
                <hr />
                <ul>{@render entries(list, 'line')}</ul>
            {/if}
            {#if cards.length === 0 && rows.length === 0}
                <div class="empty">That's everything.</div>
            {/if}
            {#if kind === first}
                <hr />
                <LeftOut groups={reading.leftOut} onclear={reading.clear} />
                {#each CLOSED as { state, label } (state)}
                    <Closed {label} {reading} which={state} />
                {/each}
            {/if}
        </div>
    {/each}
</main>

{#if reading.note !== null}
    <Toast message={reading.note.message} onundo={reading.note.undo ?? undefined} />
{/if}

<style>
    main {
        max-width: 1040px;
        margin: 0 auto;
        padding: 32px 24px 80px;
    }

    hr {
        margin: 36px 0 20px;
        border: 0;
        border-top: 1px solid var(--line);
    }

    .cards {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
        gap: 20px;
    }

    ul {
        margin: 8px 0 12px;
        columns: 2 380px;
        column-gap: 32px;
    }

    .setup {
        margin-bottom: 24px;
        color: var(--mut);
        font-size: var(--fs-text);
    }

    .setup a,
    .empty a {
        color: var(--fg);
        text-decoration: underline;
    }

    .empty {
        padding: 60px 0;
        color: var(--mut);
        font: italic var(--fs-body) var(--serif);
        text-align: center;
    }
</style>
