<!--
  @component

  Some of a menu's items that belong together, with a line between them and the section before
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        children: Snippet;
    }

    let { children }: Props = $props();
</script>

<ul>{@render children()}</ul>

<style>
    ul {
        padding: 6px;
    }

    ul:not(:first-child) {
        border-top: 1px solid var(--line);
    }
</style>
