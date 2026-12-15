<!--
  @component

  A page that shows one short message in the middle of the screen: logging in, or creating a passkey
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        children: Snippet;
    }

    let { children }: Props = $props();
</script>

<!-- Every page names itself: a title stays in the browser after its page is left, until another is set. -->
<svelte:head><title>Mo News</title></svelte:head>

<main>
    {@render children()}
</main>

<style>
    main {
        display: grid;
        gap: 16px;
        align-content: center;
        justify-items: center;
        min-height: 100dvh;
        padding: 24px;
        font-family: var(--serif);
        text-align: center;
    }
</style>
