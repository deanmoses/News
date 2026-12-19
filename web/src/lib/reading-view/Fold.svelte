<!--
  @component

  A section under the reading view's items that the user folds and unfolds: what was left out, what they read and what
  they would not. Under the tabs it starts folded; the search, which shows the same sections, starts it open.
-->
<script lang="ts">
    import type { Place } from '@news/shared';
    import type { Snippet } from 'svelte';
    import Summary from '#lib/ui/Summary.svelte';
    import { closeUp } from '#lib/reading-view/closeUp.ts';
    import { PLACED } from './opening.ts';

    interface Props {
        label: string;
        /** Where its items are, for what is recorded of an open or a close (opening.ts). */
        place: Place;
        /**
         * The labels of the sections that are unfolded, which this adds its own to and takes it from, so that it is as
         * the user left it when it is drawn again. Without it, it starts unfolded.
         */
        unfolded?: Set<string> | undefined;
        /** Called each time it is opened. */
        onopen?: (() => void) | undefined;
        children: Snippet;
    }

    let { label, place, unfolded, onopen, children }: Props = $props();
</script>

<details
    open={unfolded?.has(label) ?? true}
    ontoggle={(event) => {
        if (event.currentTarget.open) {
            unfolded?.add(label);
            onopen?.();
        } else {
            unfolded?.delete(label);
        }
    }}
    {@attach closeUp}
    {...{ [PLACED]: place }}
>
    <Summary><span>{label}</span></Summary>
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

    span {
        font-weight: 600;
    }
</style>
