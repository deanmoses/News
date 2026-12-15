<!--
  @component

  A section under the reading view's items that the reader folds and unfolds: what was left out, what they read and what
  they would not. Under the tabs it starts folded; the search, which shows the same sections, starts it open.
-->
<script lang="ts">
    import type { Snippet } from 'svelte';
    import { closeUp } from '#lib/reading-view/closeUp.ts';

    interface Props {
        label: string;
        /** Whether it starts unfolded. */
        open?: boolean | undefined;
        /** Called each time it is opened. */
        onopen?: (() => void) | undefined;
        children: Snippet;
    }

    let { label, open = false, onopen, children }: Props = $props();
</script>

<details
    {open}
    ontoggle={(event) => {
        if (event.currentTarget.open) {
            onopen?.();
        }
    }}
    {@attach closeUp}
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
