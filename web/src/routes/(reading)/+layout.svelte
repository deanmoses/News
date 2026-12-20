<!--
  @component

  What the tabs and the search have in common: the header, the note with its Undo, the strip of a trial under the header, be it
  the one the reading view is shown under or one the user has and is not looking at, and the one `Reading` they all show, which is here so that going between them neither fetches anything nor makes a second copy
-->
<script lang="ts">
    import { onMount } from 'svelte';
    import { afterNavigate, goto } from '$app/navigation';
    import { page } from '$app/state';
    import { MediaQuery } from 'svelte/reactivity';
    import { loadTrialReadingView } from '#lib/reading-view/api.ts';
    import { takeArrival } from '#lib/reading-view/arriving.ts';
    import { closeUp } from '#lib/reading-view/closeUp.ts';
    import { setReading } from '#lib/reading-view/context.ts';
    import Header from '#lib/reading-view/Header.svelte';
    import { reportLoadTime } from '#lib/reading-view/loadTime.ts';
    import { tabShown, trialHref, trialOf } from '#lib/reading-view/place.ts';
    import { Reading, SERVER } from '#lib/reading-view/reading.svelte.ts';
    import { onReturn } from '#lib/reading-view/return.ts';
    import { leaveSearch, openSearch } from '#lib/reading-view/steps.ts';
    import Tabs from '#lib/reading-view/Tabs.svelte';
    import Together from '#lib/reading-view/Together.svelte';
    import Toast from '#lib/reading-view/Toast.svelte';
    import TrialTabs from '#lib/trial/TrialTabs.svelte';
    import { watchTrial } from '#lib/trial/watch.ts';
    import type { LayoutProps } from './$types';

    let { data, params, children }: LayoutProps = $props();

    /** Whether the user has read that the trial is gone. */
    let isGoneRead = $state(false);

    const reading = new Reading({
        loaded: () => data,
        onloggedout: () => void goto('/login'),
        // A trial's reading view is for looking at: a story closed there would be closed for good.
        frozen: () => data.preview !== null && data.preview !== 'gone',
        // Under a trial the reading view is asked for as the trial has it, each time it is asked for again.
        server: {
            ...SERVER,
            loadReadingView: async () =>
                data.preview === null || data.preview === 'gone' ? SERVER.loadReadingView() : loadTrialReadingView(),
        },
    });
    setReading(reading);

    let searching = $derived(page.route.id === '/(reading)/search');
    let tab = $derived(searching ? null : tabShown(reading.tabs, params.tab));
    let trial = $derived(trialOf(page.url));

    /** How the user's trial was last said to stand, by its id, since the reading view was fetched. */
    let told = $state.raw<{ id: number; state: 'scoring' | 'ready' | 'failed' | 'gone' } | null>(null);
    /**
     * The trial the user has while they look at their own reading view, which a strip says and leads to. Asking how it
     * stands changes nothing of the stories, as fetching the reading view again would.
     */
    let own = $derived.by(() => {
        const has = reading.view.trial;
        if (data.preview !== null || has === null) {
            return null;
        }
        const state = told?.id === has.id ? told.state : has.state;
        return state === 'gone' ? null : { ...has, state };
    });
    let isOwnScoring = $derived(own?.state === 'scoring');
    let ownId = $derived(own?.id ?? null);

    $effect(() => {
        const id = isOwnScoring ? ownId : null;
        const stop =
            id === null
                ? null
                : watchTrial(id, (now) => {
                      told = { id, state: now === 'gone' ? 'gone' : now.state };
                  });
        return () => stop?.();
    });

    onMount(() => {
        const arrival = takeArrival();
        if (arrival !== null) {
            reading.say(arrival);
        }
    });

    /** Whether the window is too narrow for the header to hold the tabs with their names. */
    const narrow = new MediaQuery('(width < 640px)');
    /** One tab alone is no choice, and is not shown. */
    let hasTabs = $derived(reading.tabs.length > 1);
    /** Whether the tabs are a bar along the foot of the window. */
    let hasBar = $derived(hasTabs && narrow.current);

    /** The address of where the user is, in the live reading view or, for an id, in that trial's. */
    function here(id: number | null): string {
        const { pathname, searchParams } = page.url;
        const kept = [...searchParams].filter(([name]) => name !== 'trial');
        const query = new URLSearchParams(id === null ? kept : [...kept, ['trial', String(id)]]).toString();
        return query === '' ? pathname : `${pathname}?${query}`;
    }

    /** Where the trial's strip leads: this place in each reading view, and the trial's own page. */
    function hrefsOf(id: number): { live: string; trial: string; details: string } {
        return { live: here(null), trial: here(id), details: trialHref(id) };
    }

    /** Takes the trial's strip away, and the trial out of the address. */
    function leaveTrial(): void {
        isGoneRead = true;
        void goto(here(null), {
            replace: true,
            reset: false,
            state: page.state,
            persistState: true,
        });
    }

    afterNavigate(({ type }) => {
        if (type === 'enter') {
            reportLoadTime();
        }
    });

    $effect(() => onReturn(() => void comeBack()));

    /** Shows the reading view as it is now, from the top if its list changed while the user was away. */
    async function comeBack(): Promise<void> {
        if ((await reading.refresh()) === 'changed') {
            window.scrollTo(0, 0);
        }
    }
</script>

<!-- Every page names itself: a title stays in the browser after its page is left, until another is set. -->
<svelte:head><title>Mo News</title></svelte:head>

<div class="window">
    <main {@attach closeUp}>
        <Header
            hasTabs={hasTabs && !hasBar}
            onsearch={searching ? leaveSearch : openSearch}
            run={reading.view.run}
            {tab}
            tabs={reading.tabs}
            {trial}
        />
        {#if data.preview === 'gone'}
            {#if !isGoneRead}<TrialTabs onclose={leaveTrial} trial="gone" />{/if}
        {:else if data.preview !== null}
            <TrialTabs hrefs={hrefsOf(data.preview.id)} showing="trial" trial={data.preview} />
        {:else if own !== null}
            <TrialTabs hrefs={hrefsOf(own.id)} showing="live" trial={own} />
        {/if}
        {@render children()}
    </main>

    <div class="foot">
        <!-- There even when empty, as a screen reader announces only what comes into a status it already knows of. Each
             note is drawn afresh, so that one with the same words as the last is announced too. -->
        <div class="toast" role="status">
            {#key reading.note}
                {#if reading.note !== null}
                    <Toast message={reading.note.message} onundo={reading.note.undo ?? undefined} />
                {/if}
            {/key}
        </div>
        {#if hasBar}
            <Tabs look="bar" {tab} tabs={reading.tabs} {trial} />
        {/if}
    </div>
</div>
<Together together={reading.together} />

<style>
    /* At least as tall as the window, so that the foot is at the bottom of it under a short list too. */
    .window {
        display: flex;
        flex-direction: column;
        min-height: 100dvh;
    }

    /* A column, so that the welcome can fill what the header leaves. */
    main {
        display: flex;
        flex: 1;
        flex-direction: column;
        width: 100%;
        max-width: 1040px;
        margin: 0 auto;
        padding: 32px 24px 80px;
    }

    /* Stays in sight as the list scrolls under it, and takes its own room at the list's end, so nothing needs to know how
       tall it is. With no bar in it, it has no height. */
    .foot {
        position: sticky;
        bottom: 0;
        z-index: 1;
    }

    /* Above whatever the foot holds, taking no room, so that the list does not move as it comes and goes. */
    .toast {
        position: absolute;
        inset-inline: 16px;
        bottom: calc(100% + 24px);
        width: fit-content;
        margin-inline: auto;
    }
</style>
