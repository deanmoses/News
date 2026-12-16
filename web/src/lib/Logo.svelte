<!--
  @component

  The M at the top left of a page, which is a link to the news wherever it is
-->
<script lang="ts">
    interface Props {
        href: string;
        /** What the link is for, said to a screen reader. */
        label: string;
        /** The link's tooltip. */
        title?: string | undefined;
        /** Called when the link is pressed, before it is followed. */
        onclick?: ((event: MouseEvent) => void) | undefined;
    }

    let { href, label, title, onclick }: Props = $props();
</script>

<a aria-label={label} {href} {onclick} {title}>
    <img alt="" src="/favicon.svg" />
</a>

<style>
    /* Large enough to hit with a thumb, which the M alone is not. */
    a {
        display: flex;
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
