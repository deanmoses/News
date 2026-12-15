<!--
  @component

  The bar over the reading view while it is shown under a trial of the preferences: what is being tried, and the two
  ways out
-->
<script lang="ts">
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
    {#if preview === 'gone'}
        <p>That trial is no longer there. This is the reading view as it is.</p>
        <a href="/">Close</a>
    {:else}
        <p>
            <strong>Trial</strong>
            {preview.note ?? 'The reading view as it would be.'}
            {#if STATES[preview.state] !== null}<em>{STATES[preview.state]}.</em>{/if}
            {#if problem !== null}<em role="alert">{problem}</em>{/if}
        </p>
        <button disabled={busy || preview.state !== 'ready'} onclick={async () => leave(acceptTrial)} type="button">
            Accept
        </button>
        <button disabled={busy} onclick={async () => leave(rejectTrial)} type="button">Reject</button>
    {/if}
</aside>

<style>
    /* It stays in reach however far the reader scrolls, since the way out of a trial is here alone. */
    aside {
        position: sticky;
        top: 0;
        z-index: 2;
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        align-items: center;
        justify-content: center;
        padding: 10px 16px;
        background: var(--fg);
        color: var(--bg);
        font-size: var(--fs-text);
    }

    p {
        flex: 1 1 300px;
        max-width: 720px;
        margin: 0;
    }

    strong {
        margin-right: 8px;
        font-size: var(--fs-meta);
        letter-spacing: 0.06em;
        text-transform: uppercase;
    }

    em {
        margin-left: 8px;
        color: var(--warn);
        font-style: normal;
    }

    button,
    a {
        min-width: 96px;
        padding: 8px 20px;
        border: 1px solid var(--bg);
        border-radius: var(--radius-s);
        background: transparent;
        color: var(--bg);
        font: inherit;
        font-weight: 600;
        text-align: center;
        text-decoration: none;
        cursor: pointer;
    }

    button:first-of-type {
        background: var(--bg);
        color: var(--fg);
    }

    button:disabled {
        opacity: 0.45;
        cursor: default;
    }
</style>
