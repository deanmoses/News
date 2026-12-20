<!--
  @component

  A trial's own page, where the address Claude gives leads. While the trial is scored it shows no story, since there is
  nothing of the trial to look at yet, and becomes by itself what the trial would change once there is. From there the
  trial is accepted or rejected, or looked at as the reading view it would make
-->
<script lang="ts">
    import { goto } from '$app/navigation';
    import { errorText } from '#lib/http.ts';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import { acceptTrial, rejectTrial } from '#lib/reading-view/api.ts';
    import { sayOnArrival } from '#lib/reading-view/arriving.ts';
    import { tabHref } from '#lib/reading-view/place.ts';
    import { minutesToScore } from '#lib/scoringTime.ts';
    import Changes from '#lib/trial/Changes.svelte';
    import Decide from '#lib/trial/Decide.svelte';
    import { watchTrial } from '#lib/trial/watch.ts';
    import Button from '#lib/ui/Button.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();

    /** The trial as it was last said to stand, once that is later than what the page was loaded with. */
    let told = $state.raw<PageProps['data']['trial'] | null>(null);
    let trial = $derived(told ?? data.trial);
    let isScoring = $derived(trial !== 'gone' && trial.state === 'scoring');

    /** Whether the trial is being removed, by Cancel or Discard. */
    let isRemoving = $state(false);
    let problem = $state<string | null>(null);

    $effect(() => {
        const stop = isScoring
            ? watchTrial(data.id, (now) => {
                  told = now;
              })
            : null;
        return () => stop?.();
    });

    /** Accepts the trial. The reading view is then what the trial showed, and says so. */
    async function accept(): Promise<void> {
        await acceptTrial();
        sayOnArrival('Your new preferences are saved');
        await goto('/');
    }

    /** Rejects the trial, which leaves the reading view as it is. */
    async function reject(): Promise<void> {
        await rejectTrial();
        await goto('/');
    }

    /** Removes a trial that is scoring or has failed. */
    async function remove(): Promise<void> {
        isRemoving = true;
        problem = null;
        try {
            await reject();
        } catch (error) {
            problem = errorText(error);
            isRemoving = false;
        }
    }
</script>

<svelte:head><title>Trial · Mo News</title></svelte:head>

<MaintenancePage title="Trial">
    {#if trial === 'gone'}
        <div class="waiting">
            <p>That trial is no longer there.</p>
            <div class="ways-out"><Button href="/" look="primary"><span class="m"></span>Back home</Button></div>
        </div>
    {:else if trial.state === 'ready'}
        <p class="tried first"><Meta block>What's being tried</Meta>{trial.note ?? 'A change to your preferences'}</p>
        <div class="look">
            <Button href={tabHref('read', trial.id)}><span class="m plain"></span>See the reading view</Button>
        </div>
        {#if trial.comparison !== null}<Changes comparison={trial.comparison} />{/if}
        <div class="decide"><Decide onaccept={accept} onreject={reject} /></div>
    {:else}
        <div class="waiting">
            <h2 role="status">
                {#if trial.state === 'scoring'}
                    <span class="working"></span>Please wait, your trial is processing…
                {:else}
                    Your trial failed
                {/if}
            </h2>
            <!-- Named as what is tried, since a note alone reads as something the page says of itself. -->
            <p class="tried"><Meta block>What's being tried</Meta>{trial.note ?? 'A change to your preferences'}</p>
            {#if trial.state === 'scoring'}
                <Note>
                    The trial is currently re-scoring your stories.
                    {#if data.toScore !== null && data.toScore > 0}
                        It takes about {minutesToScore(data.toScore)}.
                    {/if}
                </Note>
                <Note>Your live news won't change unless you accept the results of the trial.</Note>
            {:else if trial.error !== null}
                <Note bad>{trial.error}</Note>
            {/if}
            {#if problem !== null}<Note bad>{problem}</Note>{/if}
            <div class="ways-out">
                <button class="quiet" disabled={isRemoving} onclick={() => void remove()} type="button">
                    {trial.state === 'scoring' ? 'Cancel trial' : 'Discard trial'}
                </button>
                <Button href="/" look="primary"><span class="m"></span>Back home</Button>
            </div>
        </div>
    {/if}
</MaintenancePage>

<style>
    /* In the middle of the page, as what stands in place of the news is. */
    .waiting {
        max-width: 460px;
        margin: 0 auto;
        padding: 40px 0;
        text-align: center;
        text-wrap: balance;
    }

    h2 {
        margin: 0 0 20px;
        font-family: var(--serif);
        font-size: var(--fs-title);
    }

    /* A ring that turns, to say that something is going on: the page changes by itself when it is done. */
    .working {
        display: inline-block;
        width: 0.8em;
        height: 0.8em;
        margin-right: 0.5em;
        border: 2px solid var(--line);
        border-top-color: currentcolor;
        border-radius: 50%;
        vertical-align: -0.08em;
        animation: turn 1.2s linear infinite;
    }

    @keyframes turn {
        to {
            transform: rotate(360deg);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .working {
            animation: none;
        }
    }

    /* Set apart as one thing, between lines, with its label over it. */
    .tried {
        margin-bottom: 20px;
        padding: 12px 0;
        border-block: 1px solid var(--line);
        text-align: center;
        text-wrap: balance;
    }

    /* Where it opens the page it has no lines: the header is over it, and the other look at the trial under it. */
    .first {
        margin-bottom: 0;
        padding-top: 0;
        border: 0;
    }

    .look {
        display: flex;
        justify-content: center;
        margin-bottom: 36px;
    }

    /* The two ways out stay at the foot of the window, and the lists go under them: they are long, and the way out of a
       trial is here alone. */
    .decide {
        position: sticky;
        bottom: 0;
        z-index: 1;
        padding: 12px 0 calc(12px + env(safe-area-inset-bottom));
        border-top: 1px solid var(--line);
        background: var(--bg);
    }

    /* The way home at the right, as the buttons of a trial are, and the way to end it quiet at the left. */
    .ways-out {
        display: flex;
        gap: 12px;
        align-items: center;
        justify-content: space-between;
        margin-top: 28px;
    }

    /* The M reversed: a square in the colour of the button's words, with the M in the button's own colour, green unless said. */
    .m {
        width: 22px;
        height: 22px;
        margin-left: -4px;
        border-radius: var(--radius-s);
        background: currentcolor;
    }

    .m::before {
        display: block;
        height: 100%;
        background: var(--in, var(--ok));
        content: '';
        mask: url('/favicon.svg') center / 20px no-repeat;
    }

    /* On a plain button the M is in that button's colour. */
    .plain {
        --in: var(--card);
    }

    /* A link in all but name: it changes something, so it is a button, and stays out of the way of the one that does not. */
    .quiet {
        padding: 6px 0;
        border: 0;
        background: none;
        color: var(--mut);
        font: inherit;
        font-size: var(--fs-text);
        text-decoration: underline;
        cursor: pointer;
    }

    .quiet:disabled {
        cursor: default;
        opacity: 0.5;
    }
</style>
