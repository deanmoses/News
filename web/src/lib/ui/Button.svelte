<!--
  @component

  A button with words on it, or a link that looks like one when it is given an address. A button that is a drawing, or
  that one place alone has, is that place's own
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        /**
         * `primary` is what the user is invited to do, such as to follow someone, and `secondary` is anything else. `pill` is
         * the one thing to do on its page. `start` is the same but filled, for one that floats over what is under it.
         */
        look?: 'primary' | 'secondary' | 'pill' | 'start';
        /** Where it goes, for one that is a link. */
        href?: string | undefined;
        disabled?: boolean;
        /** Whether it sends the form it is in. */
        submit?: boolean;
        /** Whether what it opens is open, for one that opens something. */
        expanded?: boolean | undefined;
        /** The id of the popover it opens and closes. */
        popovertarget?: string | undefined;
        onclick?: (() => void) | undefined;
        children: Snippet;
    }

    let {
        look = 'secondary',
        href,
        disabled = false,
        submit = false,
        expanded,
        popovertarget,
        onclick,
        children,
    }: Props = $props();
</script>

{#if href === undefined}
    <button
        class={look}
        aria-expanded={expanded}
        {disabled}
        {onclick}
        {popovertarget}
        type={submit ? 'submit' : 'button'}
    >
        {@render children()}
    </button>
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

    .primary,
    .secondary {
        display: inline-flex;
        gap: 7px;
        align-items: center;
        padding: 6px 14px;
        background: var(--card);
        font-size: var(--fs-text);
    }

    .secondary:disabled {
        color: var(--mut);
    }

    .primary {
        border-color: var(--ok);
        background: var(--ok);
        color: var(--bg);
    }

    .primary:disabled {
        opacity: 0.45;
    }

    .pill {
        padding: 12px 24px;
        border-color: currentcolor;
        border-radius: 999px;
        background: none;
        color: inherit;
    }

    .start {
        display: block;
        padding: 12px 28px;
        border-color: var(--ok);
        border-radius: 999px;
        background: var(--ok);
        box-shadow: 0 6px 24px rgb(0 0 0 / 35%);
        color: var(--bg);
    }

    .pill:disabled {
        opacity: 0.5;
    }

    @media (hover: hover) {
        .secondary:hover:not(:disabled) {
            border-color: var(--mut);
            background: var(--tile);
        }

        .start:hover,
        .primary:hover:not(:disabled) {
            filter: brightness(1.1);
        }

        .pill:hover:not(:disabled) {
            background: var(--hover);
        }
    }
</style>
