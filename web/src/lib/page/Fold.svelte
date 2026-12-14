<!--
  @component

  A section under the page's items that stays folded until the reader opens it: what was left out, and what was closed.
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        label: string;
        /** Called each time it is opened. */
        onopen?: (() => void) | undefined;
        children: Snippet;
    }

    let { label, onopen, children }: Props = $props();
</script>

<details
    ontoggle={(event) => {
        if (event.currentTarget.open) {
            onopen?.();
        }
    }}
>
    <summary>{label}</summary>
    {@render children()}
</details>

<style>
    details {
        padding: 8px 0;
        border-bottom: 1px solid var(--line);

        /* An item slid aside by a swipe must not widen the page. */
        overflow-x: clip;
    }

    summary {
        font-weight: 600;
        cursor: pointer;
    }
</style>
