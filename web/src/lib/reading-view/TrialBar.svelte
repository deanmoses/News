<!--
  @component

  The bar of a trial of the preferences, over a reading view: what is being tried, and the way to the trial's own page,
  where alone it is decided. It is over the reading view as the trial would have it, and over the user's own while they
  have a trial, which it also says the state of
-->
<script lang="ts">
    import { slide } from 'svelte/transition';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';

    interface Props {
        /** The trial, or `gone` when the address names one that is no longer there. */
        trial: { note: string | null; state: 'scoring' | 'ready' | 'failed' } | 'gone';
        /** The trial's own page, and what the button that leads there says. */
        open?: { href: string; label: string; look?: 'primary' } | undefined;
        /** Whether to say how the trial stands, where that is not plain from what is under the bar. */
        stands?: boolean | undefined;
        /** Called when the user has read that the trial is gone. */
        onclose?: (() => void) | undefined;
    }

    let { trial, open, stands = false, onclose }: Props = $props();

    const STATES = { scoring: 'Scoring', ready: 'Ready', failed: 'The scoring failed' } as const;

    /** How long the bar takes to slide away: as long as an item does. */
    const LEAVE_MS = 180;

    function leaveMs(): number {
        return matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : LEAVE_MS;
    }
</script>

<aside aria-label="Trial" out:slide={{ duration: leaveMs() }}>
    <div class="inner">
        {#if trial === 'gone'}
            <p class="said">That trial is no longer there. This is the reading view as it is.</p>
            <div class="ways-out"><Button onclick={onclose}>Close</Button></div>
        {:else}
            <div class="said">
                <p class="note">
                    <strong>Trial</strong>
                    {trial.note ?? (stands ? 'A change to your preferences' : 'The reading view as it would be.')}
                </p>
                {#if stands}
                    <p class={['state', { bad: trial.state === 'failed' }]}>{STATES[trial.state]}</p>
                {/if}
            </div>
            {#if open !== undefined}
                <div class="ways-out">
                    <Button href={open.href} look={open.look ?? 'secondary'}>
                        <Icon name="trial" size={18} />{open.label}
                    </Button>
                </div>
            {/if}
        {/if}
    </div>
</aside>

<style>
    /* It stays in reach however far the user scrolls, since the way back to the trial is here alone. */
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
        margin-left: auto;
    }
</style>
