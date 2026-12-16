<!--
  @component

  The small celebration when the user marks something read that people they follow have read too: a heart and who they
  are, over the middle of the screen for a moment. Clicks and swipes go through it to what is under it. Another while
  one is showing changes its words and beats the heart again, so that closing several items quickly makes nothing flash.

  Keep it on the page whether or not there is anything to say: a screen reader announces only what comes into an element
  that was already there.
-->
<script lang="ts">
    import { fade } from 'svelte/transition';
    import { bothRead } from '#lib/people.ts';
    import Icon from '#lib/ui/Icon.svelte';
    import type { Together } from './reading.svelte.ts';

    interface Props {
        /** Whom the user has just read something in common with; null most of the time. */
        together: Together | null;
    }

    let { together }: Props = $props();
</script>

<div class="place" role="status">
    {#if together !== null}
        <div class="card" transition:fade={{ duration: 200 }}>
            {#key together}
                <div class="heart"><Icon name="heart" size={88} /></div>
            {/key}
            {bothRead(together.usernames)}
        </div>
    {/if}
</div>

<style>
    /* A little above the middle, clear of the toast. */
    .place {
        position: fixed;
        inset: 0 0 16%;
        display: grid;
        place-items: center;
        pointer-events: none;
    }

    .card {
        display: flex;
        flex-direction: column;
        gap: 8px;
        align-items: center;
        max-width: min(300px, calc(100vw - 48px));
        padding: 24px 28px;
        border-radius: 24px;
        background: color-mix(in srgb, var(--card), transparent 18%);
        box-shadow: 0 6px 24px rgb(0 0 0 / 18%);
        font: var(--fs-title) / 1.25 var(--serif);
        text-align: center;
        text-wrap: balance;
        backdrop-filter: blur(14px);
    }

    .heart {
        color: var(--heart);
    }

    @media (prefers-reduced-motion: no-preference) {
        .heart {
            animation: beat 500ms ease-out;
        }
    }

    @keyframes beat {
        0% {
            transform: scale(0.3);
        }

        45% {
            transform: scale(1.3);
        }

        100% {
            transform: scale(1);
        }
    }
</style>
