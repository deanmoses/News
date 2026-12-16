<!--
  @component

  What the tabs and the search have in common: the header, the note with its Undo, the bar of a trial, and the one
  `Reading` they all show, which is here so that going between them neither fetches anything nor makes a second copy
-->
<script lang="ts">
    import { afterNavigate, goto } from '$app/navigation';
    import { page } from '$app/state';
    import { MediaQuery } from 'svelte/reactivity';
    import { acceptTrial, loadTrialReadingView, rejectTrial } from '#lib/reading-view/api.ts';
    import { closeUp } from '#lib/reading-view/closeUp.ts';
    import { setReading } from '#lib/reading-view/context.ts';
    import Header from '#lib/reading-view/Header.svelte';
    import { reportLoadTime } from '#lib/reading-view/loadTime.ts';
    import { tabShown, trialOf } from '#lib/reading-view/place.ts';
    import { Reading, SERVER } from '#lib/reading-view/reading.svelte.ts';
    import { onReturn } from '#lib/reading-view/return.ts';
    import { leaveSearch, openSearch } from '#lib/reading-view/steps.ts';
    import Tabs from '#lib/reading-view/Tabs.svelte';
    import Together from '#lib/reading-view/Together.svelte';
    import Toast from '#lib/reading-view/Toast.svelte';
    import TrialBar from '#lib/reading-view/TrialBar.svelte';
    import type { LayoutProps } from './$types';

    let { data, params, children }: LayoutProps = $props();

    /** Whether the trial has been accepted or rejected here, so that the reading view is again the user's own. */
    let isDecided = $state(false);
    /** Whether the trial's bar has done its work. */
    let isBarDone = $state(false);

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
    setReading(reading);

    let searching = $derived(page.route.id === '/(reading)/search');
    let tab = $derived(searching ? null : tabShown(reading.tabs, params.tab));
    let trial = $derived(trialOf(page.url));

    /** Whether the window is too narrow for the header to hold the tabs with their names. */
    const narrow = new MediaQuery('(width < 640px)');
    /** One tab alone is no choice, and is not shown. */
    let hasTabs = $derived(reading.tabs.length > 1);
    /** Whether the tabs are a bar along the foot of the window. */
    let hasBar = $derived(hasTabs && narrow.current);

    /** Takes the trial's bar away, and the trial out of the address. */
    function leaveTrial(): void {
        isBarDone = true;
        const { pathname, searchParams } = page.url;
        const rest = [...searchParams].filter(([name]) => name !== 'trial');
        const query = new URLSearchParams(rest).toString();
        void goto(query === '' ? pathname : `${pathname}?${query}`, {
            replace: true,
            reset: false,
            state: page.state,
            persistState: true,
        });
    }

    /**
     * Accepts the trial. What is showing is already what the trial's scores make of it, so it stays as it is, and is
     * only brought up to date behind the user's back.
     */
    async function accept(): Promise<void> {
        await acceptTrial();
        isDecided = true;
        leaveTrial();
        reading.say('Your new preferences are saved');
        void reading.refresh();
    }

    /** Rejects the trial, and puts the reading view as it is in the place of the trial's. */
    async function reject(): Promise<void> {
        await rejectTrial();
        isDecided = true;
        const refreshed = await reading.refresh();
        if (refreshed === 'failed') {
            // The trial's reading view is still showing, and must not pass for the user's own.
            location.assign('/');
            return;
        }
        leaveTrial();
        if (refreshed === 'changed') {
            window.scrollTo(0, 0);
        }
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
    {#if data.preview !== null && !isBarDone}
        <TrialBar onaccept={accept} onclose={leaveTrial} onreject={reject} preview={data.preview} />
    {/if}

    <main {@attach closeUp}>
        <Header
            hasTabs={hasTabs && !hasBar}
            onsearch={searching ? leaveSearch : openSearch}
            run={reading.view.run}
            {tab}
            tabs={reading.tabs}
            {trial}
        />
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
