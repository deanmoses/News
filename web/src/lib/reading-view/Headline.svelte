<!--
  @component

  The headline of a card or a row, which opens the item
-->
<script lang="ts">
    import { opening } from './opening.ts';

    interface Props {
        title: string;
        /** The item's id, by which an open of it is recorded. */
        id: string;
        link: string;
        /** 2 for a card's, which is the larger, and 3 for a row's. */
        level: 2 | 3;
    }

    let { title, id, link, level }: Props = $props();
</script>

{#snippet words()}
    <a {...opening(id, link)}>{title}</a>
{/snippet}

{#if level === 2}
    <h2>{@render words()}</h2>
{:else}
    <h3>{@render words()}</h3>
{/if}

<style>
    h2 {
        font: 600 var(--fs-title) / 1.25 var(--serif);
    }

    h3 {
        font: 600 var(--fs-body) / 1.3 var(--serif);
    }

    /* A headline's lines break at near the same length, so that no word is left on a line of its own, and its figures
       stand on the line, which some serifs draw dipping below it. This comes after the headlines' `font`, which would
       otherwise put the figures back as the typeface has them. */
    h2,
    h3 {
        margin: 0;
        font-variant-numeric: lining-nums;
        text-wrap: balance;
    }

    @media (hover: hover) {
        a:hover {
            text-decoration: underline;
            text-decoration-color: var(--acc);
        }
    }
</style>
