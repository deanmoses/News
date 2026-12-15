<!--
  @component

  The frame of the pages behind the reading view, which the M there leads to: a header with the M, which goes back to the
  news, and a link to each of these pages, and under it what the page holds
-->
<script lang="ts">
    import type { Snippet } from 'svelte';
    import Logo from '#lib/Logo.svelte';

    const PAGES = [
        { href: '/status', label: 'Status' },
        { href: '/sources', label: 'Sources' },
        { href: '/apps', label: 'Apps' },
    ] as const;

    interface Props {
        /** The page showing. */
        current: (typeof PAGES)[number]['href'];
        children: Snippet;
    }

    let { current, children }: Props = $props();
</script>

<main>
    <header>
        <Logo href="/" label="Back to the news" title="Back to the news" />
        <nav>
            {#each PAGES as { href, label } (href)}
                <a aria-current={href === current ? 'page' : undefined} {href}>{label}</a>
            {/each}
        </nav>
    </header>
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
        align-items: center;
        justify-content: space-between;
        margin-bottom: 28px;
        padding: 3px 2px;
    }

    /* Drawn as the reading view's tabs are. */
    nav {
        display: flex;
        gap: 4px;
        padding: 3px;
        border-radius: var(--radius-m);
        background: var(--tile);
    }

    a {
        padding: 5px 14px;
        border-radius: var(--radius-s);
        color: var(--mut);
        font-size: var(--fs-text);
    }

    [aria-current='page'] {
        background: var(--card);
        box-shadow: 0 1px 2px rgb(0 0 0 / 15%);
        color: var(--fg);
    }
</style>
