<!--
  @component

  Small grey words beside or under what they are about: a source and its date, when something was last used, why an item
  was chosen
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        /** Whether they take lines of their own, rather than following the words before them. */
        block?: boolean;
        children: Snippet;
    }

    let { block = false, children }: Props = $props();
</script>

<span class:block>{@render children()}</span>

<style>
    span {
        color: var(--mut);
        font-size: var(--fs-meta);
    }

    .block {
        display: block;
    }
</style>
