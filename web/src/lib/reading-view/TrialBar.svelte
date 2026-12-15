<!--
  @component

  The bar over the reading view while it is shown under a trial of the preferences: what is being tried, and the two
  ways out
-->
<script lang="ts">
    import Icon from '#lib/Icon.svelte';
    import { errorText } from '#lib/http.ts';
    import { acceptTrial, rejectTrial } from './api.ts';

    interface Props {
        /** The trial the reading view is shown under, or `gone` when the address names one that is no longer there. */
        preview: { note: string | null; state: 'scoring' | 'ready' | 'failed' } | 'gone';
    }

    let { preview }: Props = $props();

    const STATES = { scoring: 'Still scoring', ready: null, failed: 'The scoring failed' } as const;

    let busy = $state(false);
    let problem = $state<string | null>(null);

    /** Accepts or rejects the trial, and then loads the reading view as it now is. */
    async function leave(how: () => Promise<void>): Promise<void> {
        busy = true;
        problem = null;
        try {
            await how();
            location.assign('/');
        } catch (error) {
            problem = errorText(error);
            busy = false;
        }
    }
</script>

<aside aria-label="Trial">
    <div class="inner">
        {#if preview === 'gone'}
            <p class="said">That trial is no longer there. This is the reading view as it is.</p>
            <a href="/">Close</a>
        {:else}
            <div class="said">
                <p class="note"><strong>Trial</strong> {preview.note ?? 'The reading view as it would be.'}</p>
                {#if STATES[preview.state] !== null}
                    <p class={['state', { bad: preview.state === 'failed' }]}>{STATES[preview.state]}.</p>
                {/if}
                {#if problem !== null}<p class="bad" role="alert">{problem}</p>{/if}
            </div>
            <div class="ways-out">
                <button class="reject" disabled={busy} onclick={async () => leave(rejectTrial)} type="button">
                    <Icon name="reject" size={16} />
                    Reject
                </button>
                <button
                    class="accept"
                    disabled={busy || preview.state !== 'ready'}
                    onclick={async () => leave(acceptTrial)}
                    type="button"
                >
                    <Icon name="accept" size={16} />
                    Accept
                </button>
            </div>
        {/if}
    </div>
</aside>

<style>
    /* It stays in reach however far the reader scrolls, since the way out of a trial is here alone. */
    aside {
        position: sticky;
        top: 0;
        z-index: 2;
        border-bottom: 1px solid var(--line);
        background: var(--card);
        font-size: var(--fs-text);
    }

    /* As wide as the reading view under it, so that the two line up. */
    .inner {
        display: flex;
        flex-wrap: wrap;
        gap: 10px 24px;
        align-items: center;
        max-width: 1040px;
        margin: 0 auto;
        padding: 10px 24px;
    }

    .said {
        flex: 1 1 260px;
        min-width: 0;
        overflow-wrap: anywhere;
    }

    p {
        margin: 0;
    }

    /* A long note scrolls in place, half a line showing that there is more, so that the bar never fills a phone. What
       became of the trial is under it, always in sight. */
    .note {
        max-height: 5.25em;
        overflow-y: auto;
    }

    strong {
        margin-right: 6px;
        color: var(--acc);
        font-weight: 600;
    }

    .state {
        color: var(--mut);
    }

    .bad {
        color: var(--no);
    }

    .ways-out {
        display: flex;
        gap: 8px;
        margin-left: auto;
    }

    button,
    a {
        display: flex;
        gap: 7px;
        align-items: center;
        padding: 7px 16px 7px 12px;
        border: 1px solid var(--line);
        border-radius: var(--radius-s);
        background: var(--bg);
        color: var(--fg);
        font: inherit;
        font-weight: 600;
        cursor: pointer;
    }

    a {
        margin-left: auto;
        padding-left: 16px;
    }

    /* Green and red are what they are on an item's own buttons. Only Accept is filled: it is the one that changes
       something. */
    .accept {
        border-color: var(--ok);
        background: var(--ok);
        color: var(--bg);
    }

    .reject :global(svg) {
        color: var(--no);
    }

    @media (hover: hover) {
        button:hover:enabled,
        a:hover {
            border-color: var(--mut);
        }

        .accept:hover:enabled {
            border-color: var(--ok);
            filter: brightness(1.1);
        }
    }

    button:disabled {
        opacity: 0.45;
        cursor: default;
    }
</style>
