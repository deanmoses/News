<!--
  @component

  A link among words, in the accent colour
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        href: string;
        children: Snippet;
    }

    let { href, children }: Props = $props();
</script>

<a {href}>{@render children()}</a>

<style>
    a {
        color: var(--acc);
    }

    @media (hover: hover) {
        a:hover {
            text-decoration: underline;
        }
    }
</style>
