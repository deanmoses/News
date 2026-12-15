<!--
  @component

  The look of a row of choices of which one is showing: a tray with the one that is raised on it. Its children are the
  choices, and say which is showing the way their kind does: a tab by `aria-selected`, a link to a page by `aria-current`
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        /** What the row is to a screen reader, when its children need it to be something. */
        role?: 'tablist' | undefined;
        children: Snippet;
    }

    let { role, children }: Props = $props();
</script>

<div {role}>
    {@render children()}
</div>

<style>
    div {
        display: flex;
        gap: 4px;
        padding: 3px;
        border-radius: var(--radius-m);
        background: var(--tile);
    }

    div > :global(*) {
        display: flex;
        padding: 5px 14px;
        border: 0;
        border-radius: var(--radius-s);
        background: none;
        color: var(--mut);
        font-size: var(--fs-text);
        cursor: pointer;
    }

    div > :global(:is([aria-selected='true'], [aria-current='page'])) {
        background: var(--card);
        box-shadow: 0 1px 2px rgb(0 0 0 / 15%);
        color: var(--fg);
    }

    @media (hover: hover) {
        div > :global(:not([aria-selected='true'], [aria-current='page']):hover) {
            background: var(--hover);
            color: var(--fg);
        }
    }
</style>
