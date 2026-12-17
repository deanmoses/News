<!--
  @component

  What the site is and what it goes by, for anyone: it needs no login, so that it can be sent to someone before they are
  invited
-->
<script lang="ts">
    import AboutText from '#lib/AboutText.svelte';
    import Nameplate from '#lib/auth/Nameplate.svelte';
    import Meta from '#lib/ui/Meta.svelte';
</script>

<svelte:head><title>About Mo News</title></svelte:head>

<main>
    <a class="name" href="/" title="Home"><Nameplate /></a>
    <AboutText />
    <p class="invitation"><Meta>By invitation only</Meta></p>
</main>

<style>
    main {
        display: grid;
        gap: 28px;
        max-width: 640px;
        margin: 0 auto;
        padding: 64px 24px 80px;
        font-family: var(--serif);
    }

    .name {
        justify-self: center;
        margin-bottom: 12px;
    }

    .invitation {
        text-align: center;
    }
</style>
