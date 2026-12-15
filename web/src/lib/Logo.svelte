<!--
  @component

  The M at the top left of a page, which is a link: from the reading view to the status page, and from
  every other page back to the news.
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        href: string;
        /** What the link is for, said to a screen reader. */
        label: string;
        /** The link's tooltip. */
        title?: string | undefined;
        /** What stands beside the M. */
        children?: Snippet | undefined;
    }

    let { href, label, title, children }: Props = $props();
</script>

<a aria-label={label} {href} {title}>
    <img alt="" src="/favicon.svg" />
    {@render children?.()}
</a>

<style>
    /* Large enough to hit with a thumb, which the M alone is not. */
    a {
        display: flex;
        gap: 8px;
        align-items: center;
        min-width: 44px;
        min-height: 44px;
    }

    img {
        display: block;
        width: 40px;
        height: 40px;
    }

    @media (hover: hover) {
        a:hover img {
            opacity: 0.7;
        }
    }
</style>
