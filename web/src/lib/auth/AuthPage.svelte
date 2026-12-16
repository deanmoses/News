<!--
  @component

  A page seen by someone who is not logged in: the site's name, and under it one short message, to log in or to create a
  passkey
-->
<script lang="ts">
    import type { Snippet } from 'svelte';
    import Nameplate from '#lib/auth/Nameplate.svelte';

    interface Props {
        children: Snippet;
    }

    let { children }: Props = $props();
</script>

<!-- Every page names itself: a title stays in the browser after its page is left, until another is set. -->
<svelte:head><title>Mo News</title></svelte:head>

<main>
    <Nameplate />
    {@render children()}
</main>

<style>
    /* Placed from the top, not centred, so that the name stays put when the message arrives under it. */
    main {
        display: grid;
        gap: 20px;
        align-content: start;
        justify-items: center;
        min-height: 100dvh;
        padding: 26dvh 24px 24px;
        font-family: var(--serif);
        text-align: center;
    }
</style>
