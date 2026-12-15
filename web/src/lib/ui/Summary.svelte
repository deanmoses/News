<!--
  @component

  What is pressed to open and close a `details`, which it goes first in: the app's own chevron in place of the browser's
  triangle, pointing right when closed and down when open, and then the words
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        /** `tall` is easy to hit with a thumb, `ruled` is that with a line under it, and `short` is a line of text. */
        look?: 'tall' | 'ruled' | 'short';
        children: Snippet;
    }

    let { look = 'tall', children }: Props = $props();
</script>

<summary class={look}>{@render children()}</summary>

<style>
    summary {
        display: flex;
        gap: 10px;
        align-items: center;
        cursor: pointer;
    }

    summary::-webkit-details-marker {
        display: none;
    }

    summary::before {
        flex: none;
        width: 7px;
        height: 7px;
        margin: 0 2px 0 3px;
        border-right: 1.7px solid var(--mut);
        border-bottom: 1.7px solid var(--mut);
        content: '';
        transform: rotate(-45deg);
    }

    :global(details[open]) > summary::before {
        transform: translateY(-2px) rotate(45deg);
    }

    .tall,
    .ruled {
        min-height: 44px;
    }

    .ruled {
        gap: 12px;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--line);
    }

    @media (hover: hover) {
        summary:hover::before {
            border-color: var(--fg);
        }
    }
</style>
