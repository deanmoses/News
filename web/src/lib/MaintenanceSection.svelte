<!--
  @component

  A section of a page behind the reading view: its heading over a line, with an icon before it or a button at the right
  where it has one, and under the line what the section holds
-->
<script lang="ts">
    import type { SourceKind } from '@news/shared';
    import type { Snippet } from 'svelte';
    import Icon from '#lib/Icon.svelte';

    interface Props {
        label: string;
        icon?: SourceKind | undefined;
        /** The button at the right of the heading. */
        action?: Snippet | undefined;
        children: Snippet;
    }

    let { label, icon, action, children }: Props = $props();
</script>

<section>
    <div>
        <h2>
            {#if icon !== undefined}<Icon name={icon} />{/if}
            {label}
        </h2>
        {@render action?.()}
    </div>
    {@render children()}
</section>

<style>
    section {
        margin-bottom: 40px;
    }

    div {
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
