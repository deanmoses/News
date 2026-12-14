<!--
  @component

  A section under the page's items that stays folded until the reader opens it: what was left out, and what was closed.
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        label: string;
        /** How many items it holds, said after its label. Absent for a section that does not count. */
        count?: number | undefined;
        /** Called each time it is opened. */
        onopen?: (() => void) | undefined;
        children: Snippet;
    }

    let { label, count, onopen, children }: Props = $props();
</script>

<details
    ontoggle={(event) => {
        if (event.currentTarget.open) {
            onopen?.();
        }
    }}
>
    <summary>
        {label}
        {#if count !== undefined}<span>({count})</span>{/if}
    </summary>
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

    span {
        color: var(--mut);
        font-weight: 400;
        font-size: var(--fs-meta);
    }
</style>
