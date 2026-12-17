<!--
  @component

  A section of a page behind the reading view: its heading over a line, with an icon before it or a button at the right
  where it has one, and under the line what the section holds. One that is long can be made to fold
-->
<script lang="ts">
    import type { SourceKind } from '@news/shared';
    import type { Snippet } from 'svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import Summary from '#lib/ui/Summary.svelte';

    interface Props {
        label: string;
        icon?: SourceKind | 'like' | 'dislike' | undefined;
        /** The button at the right of the heading. It is not there while the section is folded. */
        action?: Snippet | undefined;
        /** Whether a section that the user folds and unfolds starts unfolded. One without it does not fold. */
        open?: boolean | undefined;
        children: Snippet;
    }

    let { label, icon, action, open = $bindable(), children }: Props = $props();
</script>

{#snippet heading()}
    <h2>
        {#if icon !== undefined}<Icon name={icon} />{/if}
        {label}
    </h2>
{/snippet}

<section class:folds={open !== undefined}>
    {#if open === undefined}
        <div class="head">
            {@render heading()}
            {@render action?.()}
        </div>
        {@render children()}
    {:else}
        <!-- Beside the summary, not in it: what is in a summary is part of one button, which folds. -->
        {#if open && action !== undefined}<div class="action">{@render action()}</div>{/if}
        <details bind:open>
            <Summary look="ruled">{@render heading()}</Summary>
            {@render children()}
        </details>
    {/if}
</section>

<style>
    section {
        margin-bottom: 40px;
    }

    .folds {
        position: relative;
    }

    /* Over the right end of the summary, centred on its words, which stand above its 8px of padding and its line. */
    .action {
        position: absolute;
        top: 0;
        right: 0;
        display: flex;
        align-items: center;
        height: 35px;
    }

    /* Folded sections stand together as a list of headings. */
    section:has(> details:not([open])) {
        margin-bottom: 14px;
    }

    .head {
        display: flex;
        gap: 12px;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--line);
    }

    h2 {
        display: flex;
        gap: 10px;
        align-items: center;
        margin: 0;
        font-size: var(--fs-title);
    }
</style>
