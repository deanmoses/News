<!--
  @component

  An item's image, which opens the item, or a plain tile where it has none or it would not load. It fills what it is put in
-->
<script lang="ts">
    import { opening } from './opening.ts';

    interface Props {
        /** The image's address, or null for an item with none. */
        src: string | null;
        /** The item's id, by which an open of it is recorded. */
        id: string;
        link: string;
    }

    let { src, id, link }: Props = $props();
    /** Whether the image failed to load, as it does from a site that refuses requests from other pages. */
    let broken = $state(false);
</script>

<a {...opening(id, link)} tabindex="-1">
    {#if src !== null && !broken}
        <img
            alt=""
            loading="lazy"
            onerror={() => {
                broken = true;
            }}
            {src}
        />
    {/if}
</a>

<style>
    a {
        display: block;
        width: 100%;
        height: 100%;
        background: var(--tile);
    }

    img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
    }
</style>
