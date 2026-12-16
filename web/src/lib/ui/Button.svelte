<!--
  @component

  A button with words on it, or a link that looks like one when it is given an address. A button that is a drawing, or
  that one place alone has, is that place's own
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        /**
         * `plain` is for a page behind the reading view. `strong` stands out from the text of a bar, and `filled` is the
         * one of those that changes something. `pill` is the one thing to do on its page.
         */
        look?: 'plain' | 'strong' | 'filled' | 'pill';
        /** Where it goes, for one that is a link. */
        href?: string | undefined;
        disabled?: boolean;
        onclick?: (() => void) | undefined;
        children: Snippet;
    }

    let { look = 'plain', href, disabled = false, onclick, children }: Props = $props();
</script>

{#if href === undefined}
    <button class={look} {disabled} {onclick} type="button">{@render children()}</button>
{:else}
    <a class={look} {href}>{@render children()}</a>
{/if}

<style>
    button,
    a {
        flex: none;
        border: 1px solid var(--line);
        border-radius: var(--radius-s);
        color: var(--fg);
        font: inherit;
        cursor: pointer;
    }

    button:disabled {
        cursor: default;
    }

    .plain {
        display: inline-flex;
        gap: 7px;
        align-items: center;
        padding: 6px 14px;
        background: var(--card);
        font-size: var(--fs-text);
    }

    .plain:disabled {
        color: var(--mut);
    }

    .strong,
    .filled {
        display: flex;
        gap: 7px;
        align-items: center;
        padding: 7px 16px;
        background: var(--bg);
        font-weight: 600;
    }

    /* An icon before the words has room of its own about it. */
    :is(.strong, .filled):has(:global(svg)) {
        padding-left: 12px;
    }

    .filled {
        border-color: var(--ok);
        background: var(--ok);
        color: var(--bg);
    }

    :is(.strong, .filled):disabled {
        opacity: 0.45;
    }

    .pill {
        padding: 12px 24px;
        border-color: currentcolor;
        border-radius: 999px;
        background: none;
        color: inherit;
    }

    .pill:disabled {
        opacity: 0.5;
    }

    @media (hover: hover) {
        .plain:hover:not(:disabled) {
            border-color: var(--mut);
            background: var(--tile);
        }

        .strong:hover:not(:disabled) {
            border-color: var(--mut);
        }

        .filled:hover:not(:disabled) {
            filter: brightness(1.1);
        }

        .pill:hover:not(:disabled) {
            background: var(--hover);
        }
    }
</style>
