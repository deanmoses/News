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
        /** The page showing, when the menu leads to it. One that it does not has a `title`. */
        current?: PageHref | undefined;
        /** Its name, where that is not the menu's: a page that another of them leads to. */
        title?: string | undefined;
        /** What the page is for, in a sentence or two, where its sections do not say. */
        intro?: Snippet | undefined;
        /** The button at the right of that. */
        action?: Snippet | undefined;
        children: Snippet;
    }

    let { current, title, intro, action, children }: Props = $props();
</script>

<main>
    <header>
        <Logo href="/" label="Back to the news" title="Back to the news" />
        <h1>{title ?? PAGES.find(({ href }) => href === current)?.label}</h1>
        <div class="menu"><SiteMenu {current} /></div>
    </header>
    {#if intro !== undefined}
        <div class="intro">
            <p>{@render intro()}</p>
            {@render action?.()}
        </div>
    {/if}
    {@render children()}
</main>

<style>
    main {
        max-width: 720px;
        margin: 0 auto;
        padding: 32px 24px 80px;
    }

    /* The name is in the middle of the page, whatever the widths of the M and the menu. */
    header {
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        gap: 8px;
        place-items: center start;
        margin-bottom: 28px;
        padding: 3px 2px;
    }

    .intro {
        display: flex;
        gap: 12px;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 28px;
        color: var(--mut);
        font-size: var(--fs-text);
    }

    .menu {
        justify-self: end;
    }

    /* Quiet, so that beside the M it does not read as part of the logo. */
    h1 {
        margin: 0;
        font-weight: 500;
        font-size: var(--fs-body);
    }
</style>
