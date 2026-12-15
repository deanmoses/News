<!--
  @component

  One of a list of things with a line between each and the next. It goes in its page's own `ul` or `ol`
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        children: Snippet;
    }

    let { children }: Props = $props();
</script>

<li>{@render children()}</li>

<style>
    li {
        padding: 14px 0;
        border-top: 1px solid var(--line);
        overflow-wrap: anywhere;
    }

    li:first-child {
        padding-top: 4px;
        border-top: 0;
    }
</style>
