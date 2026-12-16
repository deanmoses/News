<!--
  @component

  The frame of the pages behind the reading view, which the menu there leads to: a header with the M, which goes back to the
  news, the page's name and that same menu, and under it a line or two on what the page is for, then its sections. What
  the pages have in common is drawn here, in MaintenanceSection and by the components in ui/
-->
<script lang="ts">
    import type { Snippet } from 'svelte';
    import Logo from '#lib/Logo.svelte';
    import { PAGES, type PageHref } from '#lib/pages.ts';
    import SiteMenu from '#lib/SiteMenu.svelte';

    interface Props {
        /** The page showing. */
        current: PageHref;
        /** What the page is for, in a sentence or two. */
        intro: Snippet;
        children: Snippet;
    }

    let { current, intro, children }: Props = $props();
</script>

<main>
    <header>
        <Logo href="/" label="Back to the news" title="Back to the news" />
        <h1>{PAGES.find(({ href }) => href === current)?.label}</h1>
        <SiteMenu {current} />
    </header>
    <p class="intro">{@render intro()}</p>
    {@render children()}
</main>

<style>
    main {
        max-width: 720px;
        margin: 0 auto;
        padding: 32px 24px 80px;
    }

    header {
        display: flex;
        gap: 8px;
        align-items: center;
        margin-bottom: 28px;
        padding: 3px 2px;
    }

    .intro {
        margin-bottom: 28px;
        color: var(--mut);
        font-size: var(--fs-text);
    }

    h1 {
        flex: 1;
        margin: 0;
        font-size: var(--fs-display);
    }
</style>
