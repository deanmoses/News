<!--
  @component

  The frame of the pages behind the reading view, which the gear there leads to: a header with the M, which goes back to the
  news, and a link to each of these pages, and under it a line or two on what the page is for, then its sections. What
  the pages have in common is drawn here, in MaintenanceSection and by the components in ui/
-->
<script lang="ts">
    import type { Snippet } from 'svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import Logo from '#lib/Logo.svelte';
    import Segments from '#lib/ui/Segments.svelte';

    const PAGES = [
        { href: '/status', label: 'Status', icon: 'status' },
        { href: '/sources', label: 'Sources', icon: 'sources' },
        { href: '/people', label: 'People', icon: 'people' },
        { href: '/prefs', label: 'Prefs', icon: 'prefs' },
        { href: '/assistant', label: 'Assistant', icon: 'assistant' },
    ] as const;

    interface Props {
        /** The page showing. */
        current: (typeof PAGES)[number]['href'];
        /** What the page is for, in a sentence or two. */
        intro: Snippet;
        children: Snippet;
    }

    let { current, intro, children }: Props = $props();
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
        align-items: center;
        justify-content: space-between;
        margin-bottom: 28px;
        padding: 3px 2px;
    }

    .intro {
        margin-bottom: 28px;
        color: var(--mut);
        font-size: var(--fs-text);
    }

    a {
        gap: 7px;
        align-items: center;
    }

    /* With their labels the tabs and the M fill 588px, so a narrower window has the icons alone and each label is left
       for a screen reader to say. Another tab needs this raised. */
    @media (width < 660px) {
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
