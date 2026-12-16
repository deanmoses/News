<!--
  @component

  The frame of the two pages of sources, with the choice between them: the user's own, and all that anyone here follows
-->
<script lang="ts">
    import type { Snippet } from 'svelte';
    import MaintenancePage from '#lib/MaintenancePage.svelte';

    const PAGES = [
        { href: '/sources', label: 'My Sources' },
        { href: '/sources/all', label: 'All Sources' },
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

<MaintenancePage {children} current="/sources" {intro}>
    {#snippet tabs()}
        {#each PAGES as { href, label } (href)}
            <a aria-current={href === current ? 'page' : undefined} {href}>{label}</a>
        {/each}
    {/snippet}
</MaintenancePage>
