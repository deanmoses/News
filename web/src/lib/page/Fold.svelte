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
        border-bottom: 1px solid var(--line);

        /* An item slid aside by a swipe must not widen the page. */
        overflow-x: clip;
    }

    details[open] {
        padding-bottom: 8px;
    }

    /* Tall enough to hit with a thumb. */
    summary {
        min-height: 44px;
        font-weight: 600;
    }
</style>
