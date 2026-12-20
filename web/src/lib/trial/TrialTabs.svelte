<!--
  @component

  The strip under the header of each place a trial of the preferences gives the user: the live reading view, the trial's
  and the trial's own page, where alone it is decided. It is a row of the three, which says which is showing and leads
  to the others, so that the user can go between the live news and the trial's. A trial that is not ready has no
  reading view yet, and the strip says how it stands. What is being tried is said in it in the trial's two places, and
  never over the live news, which it does not describe
-->
<script lang="ts">
    import { slide } from 'svelte/transition';
    import Button from '#lib/ui/Button.svelte';
    import Segments from '#lib/ui/Segments.svelte';

    interface Props {
        /** The trial, or `gone` when the address names one that is no longer there. */
        trial: { note: string | null; state: 'scoring' | 'ready' | 'failed' } | 'gone';
        /** Which of the three the strip is in. */
        showing?: 'live' | 'trial' | 'details' | undefined;
        /** Where each of the three is. */
        hrefs?: { live: string; trial: string; details: string } | undefined;
        /** Called when the user has read that the trial is gone. */
        onclose?: (() => void) | undefined;
    }

    let { trial, showing = 'live', hrefs, onclose }: Props = $props();

    /** How a trial that cannot be looked at yet stands. */
    const STANDS = { scoring: 'Your trial is scoring', failed: 'Your trial failed' } as const;

    /** How long the strip takes to slide away: as long as an item does. */
    const LEAVE_MS = 180;

    function leaveMs(): number {
        return matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : LEAVE_MS;
    }

    function current(place: typeof showing): 'page' | undefined {
        return showing === place ? 'page' : undefined;
    }
</script>

<div class="strip" out:slide={{ duration: leaveMs() }}>
    {#if trial === 'gone'}
        <div class="row">
            <p>That trial is no longer there. This is the reading view as it is.</p>
            <Button onclick={onclose}>Close</Button>
        </div>
    {:else if hrefs !== undefined}
        <div class="row">
            <!-- The two reading views each load afresh: they are different answers of the server, and the layout
                 does not load again for an address that differs only in the trial. -->
            <nav aria-label="Trial">
                <Segments>
                    <a aria-current={current('live')} data-sveltekit-reload href={hrefs.live}>Live news</a>
                    {#if trial.state === 'ready'}
                        <a aria-current={current('trial')} data-sveltekit-reload href={hrefs.trial}> Trial news </a>
                    {/if}
                    <a aria-current={current('details')} href={hrefs.details}>Trial details</a>
                </Segments>
            </nav>
            {#if showing !== 'details'}
                {#if trial.state !== 'ready'}
                    <p class={trial.state === 'failed' ? 'bad' : 'there'}>{STANDS[trial.state]}</p>
                {:else if showing === 'live'}
                    <p class="there">There's a trial in progress</p>
                {/if}
            {/if}
        </div>
        <!-- Never over the live news, which it does not describe. -->
        {#if showing !== 'live'}
            <p class="note"><strong>Trial</strong> {trial.note ?? 'A change to your preferences'}</p>
        {/if}
    {/if}
</div>

<style>
    /* Part of the page, under its header, and goes with it as the page scrolls. A box of its own, edged in the colour
       of the word Trial, so that it reads as something put into the page and not as the news' own. */
    .strip {
        margin-bottom: 28px;
        padding: 10px 12px;
        border: 1px solid var(--acc);
        border-radius: var(--radius-m);
        background: var(--card);
        font-size: var(--fs-text);
    }

    .row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 14px;
        align-items: center;
        overflow-wrap: anywhere;
    }

    /* What is tried, under the row. A long one scrolls in place, half a line showing that there is more, so that the
       strip never fills a phone. */
    .note {
        max-height: 3.75em;
        margin-top: 10px;
        overflow-y: auto;
        overflow-wrap: anywhere;
    }

    strong {
        margin-right: 6px;
        color: var(--acc);
        font-weight: 600;
    }

    .there {
        color: var(--mut);
    }

    .bad {
        color: var(--no);
    }
</style>
