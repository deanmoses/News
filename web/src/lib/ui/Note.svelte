<!--
  @component

  A paragraph that explains something, in grey, or says in red what went wrong
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        /** Whether it says that something went wrong. */
        bad?: boolean;
        children: Snippet;
    }

    let { bad = false, children }: Props = $props();
</script>

<p class:bad>{@render children()}</p>

<style>
    p {
        margin: 10px 0;
        color: var(--mut);
        font-size: var(--fs-text);
    }

    .bad {
        color: var(--no);
        overflow-wrap: anywhere;
    }
</style>
