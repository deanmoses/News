<!--
  @component

  The bar over the reading view while it is shown under a trial of the preferences: what is being tried, and the two
  ways out. Once one is chosen, what is being done takes their place until it is done, and the bar then slides away
-->
<script lang="ts">
    import { slide } from 'svelte/transition';
    import Icon from '#lib/Icon.svelte';
    import { errorText } from '#lib/http.ts';

    interface Props {
        /** The trial the reading view is shown under, or `gone` when the address names one that is no longer there. */
        preview: { note: string | null; state: 'scoring' | 'ready' | 'failed' } | 'gone';
        /** Accepts the trial, or throws why it was not. */
        onaccept: () => Promise<void>;
        /** Rejects the trial, or throws why it was not. */
        onreject: () => Promise<void>;
    }

    let { preview, onaccept, onreject }: Props = $props();

    const STATES = { scoring: 'Still scoring', ready: null, failed: 'The scoring failed' } as const;

    /** What the bar says while the server does what the reader chose. */
    const DOING = { accept: 'Saving your new preferences…', reject: 'Discarding the trial…' } as const;
    /** How long the bar takes to slide away: as long as an item does. */
    const LEAVE_MS = 180;

    let doing = $state<keyof typeof DOING | null>(null);
    let problem = $state<string | null>(null);

    /** Accepts or rejects the trial, and offers both again if it could not be done. */
    async function leave(how: keyof typeof DOING): Promise<void> {
        doing = how;
        problem = null;
        try {
            await (how === 'accept' ? onaccept() : onreject());
        } catch (error) {
            problem = errorText(error);
            doing = null;
        }
    }

    function leaveMs(): number {
        return matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : LEAVE_MS;
    }
</script>

<aside aria-label="Trial" out:slide={{ duration: leaveMs() }}>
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
                <p class="doing" role="status">{doing === null ? '' : DOING[doing]}</p>
                {#if doing === null}
                    <button class="reject" onclick={async () => leave('reject')} type="button">
                        <Icon name="reject" size={16} />
                        Reject
                    </button>
                    <button
                        class="accept"
                        disabled={preview.state !== 'ready'}
                        onclick={async () => leave('accept')}
                        type="button"
                    >
                        <Icon name="accept" size={16} />
                        Accept
                    </button>
                {/if}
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
        align-items: center;

        /* A button's height, so that the bar keeps its own when the buttons give way to what is being done. */
        min-height: calc(1lh + 16px);
        margin-left: auto;
    }

    .doing {
        font-weight: 600;
    }

    .doing:empty {
        display: none;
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
