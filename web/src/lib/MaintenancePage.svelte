<!--
  @component

  The frame of the pages behind the reading view, which the M there leads to: a header with the M, which goes back to the
  news, and a link to each of these pages, and under it what the page holds
-->
<script lang="ts">
    import type { Snippet } from 'svelte';
    import Icon from '#lib/Icon.svelte';
    import Logo from '#lib/Logo.svelte';
    import Segments from '#lib/Segments.svelte';

    const PAGES = [
        { href: '/status', label: 'Status', icon: 'status' },
        { href: '/sources', label: 'Sources', icon: 'sources' },
        { href: '/assistant', label: 'Assistant', icon: 'assistant' },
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
            <Segments>
                {#each PAGES as { href, label, icon } (href)}
                    <a aria-current={href === current ? 'page' : undefined} {href}>
                        <Icon name={icon} />
                        <span>{label}</span>
                    </a>
                {/each}
            </Segments>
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

    a {
        gap: 7px;
        align-items: center;
    }

    /* A phone has room for the icons alone, so each label is left for a screen reader to say. */
    @media (width < 500px) {
        a {
            position: relative;
        }

        span {
            position: absolute;
            overflow: hidden;
            width: 1px;
            height: 1px;
            clip-path: inset(50%);
            white-space: nowrap;
        }
    }
</style>
