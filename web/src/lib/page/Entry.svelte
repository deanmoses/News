<!--
  @component

  One item on the page, in one of three shapes: a card with a large image, a row with a thumbnail, or a line in the
  compact list, which Line.svelte draws. Swiping it, or its ✓ and ✕ buttons, clears it; a click anywhere on it opens the
  article. Swipe.svelte does both.
-->
<script lang="ts">
    import { opening } from './opening.ts';
    import type { ItemState, PageItem } from '@news/shared';
    import { displayDate } from '#lib/dates.ts';
    import { isBlank } from './icon.ts';
    import Line from './Line.svelte';
    import Swipe from './Swipe.svelte';

    interface Props {
        item: PageItem;
        shape: 'card' | 'row' | 'line';
        /** Called once the item has slid away, with what the reader meant. It answers whether the item was cleared. */
        onclear: (state: ItemState) => Promise<boolean>;
    }

    /** What marks a version of the story that is not an article. */
    const KIND_MARKS = { read: '', watch: '▶ ', listen: '🎧 ' } as const;

    let { item, shape, onclear }: Props = $props();
    /** Whether the image failed to load, as it does from a site that refuses requests from other pages. */
    let broken = $state(false);
    /** Whether the source's icon failed to load or draws nothing, either of which would leave a gap before its name. */
    let iconBroken = $state(false);
    let date = $derived(displayDate(item.publishedOn));

    function onImageError(): void {
        broken = true;
    }

    function onIconLoad(event: Event): void {
        if (event.currentTarget instanceof HTMLImageElement) {
            iconBroken = isBlank(event.currentTarget);
        }
    }
</script>

{#snippet picture()}
    <a class="picture" {...opening(item.link)} tabindex="-1">
        {#if item.image !== null && !broken}
            <img alt="" loading="lazy" onerror={onImageError} src={item.image} />
        {/if}
    </a>
{/snippet}

{#snippet meta()}
    <div class="meta">
        {#if item.icon !== null && !iconBroken}
            <img
                class="icon"
                alt=""
                onerror={() => {
                    iconBroken = true;
                }}
                onload={onIconLoad}
                src={item.icon}
            />
        {/if}{item.source} · {date}
    </div>
{/snippet}

{#snippet title()}
    <a {...opening(item.link)}>{item.title}</a>
{/snippet}

{#snippet also()}
    {#if item.also.length > 0}
        <p class="also">
            Also:
            {#each item.also as version, index (version.link)}
                {#if index > 0}<span class="dot">·</span>{/if}
                <a {...opening(version.link)}>
                    {KIND_MARKS[version.tab]}{version.source}
                </a>
            {/each}
        </p>
    {/if}
{/snippet}

<!-- The scorer's line on what the piece offers, which it leaves empty when the feed told it too little to say. -->
{#snippet why()}
    {#if item.why !== ''}<p class="why">{item.why}</p>{/if}
{/snippet}

{#if shape === 'card'}
    <div class="card">
        {@render picture()}
        <div class="pad">
            {@render meta()}
            <h2>{@render title()}</h2>
            {@render also()}
            <p class="summary">{item.summary}</p>
            {@render why()}
        </div>
        <Swipe does="clear" link={item.link} onswipe={onclear} {shape} />
    </div>
{:else if shape === 'row'}
    <div class="row" class:square={item.tab === 'listen'}>
        {@render picture()}
        <div>
            {@render meta()}
            <h3>{@render title()}</h3>
            {@render also()}
            {@render why()}
        </div>
        <Swipe does="clear" link={item.link} onswipe={onclear} {shape} />
    </div>
{:else}
    <Line
        does="clear"
        link={item.link}
        onswipe={onclear}
        publishedOn={item.publishedOn}
        source={item.source}
        title={item.title}
    >
        <div class="under">
            {@render also()}
            {@render why()}
        </div>
    </Line>
{/if}

<style>
    .card {
        display: flex;
        flex-direction: column;
        overflow: hidden;
        border: 1px solid var(--line);
        border-radius: var(--radius-l);
        background: var(--card);
    }

    .row {
        display: grid;
        grid-template-columns: 120px 1fr;
        gap: 14px;
        align-items: center;
        margin-bottom: 1px;
        padding: 12px;
        border-radius: var(--radius-m);
    }

    /* The rule under a row, drawn apart from it so that the row's rounded corners, which shape what a swipe shows
       over it, do not curl the rule's ends. */
    .row::after {
        position: absolute;
        inset: auto 0 -1px;
        border-bottom: 1px solid var(--line);
        content: '';
        pointer-events: none;
    }

    .row.square {
        grid-template-columns: 80px 1fr;
    }

    /* The image, or a plain tile where there is none or it would not load. */
    .picture {
        display: block;
        overflow: hidden;
        background: var(--tile);
    }

    .picture img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
    }

    .card .picture {
        width: 100%;
        aspect-ratio: 16 / 9;
    }

    .row .picture {
        width: 120px;
        height: 80px;
        border-radius: var(--radius-s);
    }

    .row.square .picture {
        width: 80px;
    }

    /* On a phone a wide thumbnail leaves the headline too narrow a column. */
    @media (width < 500px) {
        .row,
        .row.square {
            grid-template-columns: 72px 1fr;
            gap: 12px;
            padding: 12px 4px;
        }

        .row .picture,
        .row.square .picture {
            width: 72px;
            height: 72px;
        }
    }

    .pad {
        display: flex;
        flex: 1;
        flex-direction: column;
        padding: 14px 16px 12px;
    }

    h2 {
        margin: 6px 0 8px;
        font: 600 var(--fs-title) / 1.25 var(--serif);
    }

    h3 {
        margin: 2px 0 4px;
        font: 600 var(--fs-body) / 1.3 var(--serif);
    }

    /* A headline's lines break at near the same length, so that no word is left on a line of its own, and its figures
       stand on the line, which some serifs draw dipping below it. This comes after the headlines' `font`, which would
       otherwise put the figures back as the typeface has them. */
    h2,
    h3 {
        font-variant-numeric: lining-nums;
        text-wrap: balance;
    }

    p {
        margin: 0 0 8px;
        font-size: var(--fs-text);
    }

    /* A long summary stops at four lines, so that the cards of a row end nearer the same height. */
    .summary {
        display: -webkit-box;
        flex: none;
        overflow: hidden;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 4;
        line-clamp: 4;
    }

    .also a {
        text-decoration: underline;
        text-underline-offset: 2px;
    }

    h2 a:hover,
    h3 a:hover {
        text-decoration: underline;
        text-decoration-color: var(--acc);
    }

    .also a:hover {
        color: var(--fg);
    }

    .meta {
        color: var(--mut);
        font-size: var(--fs-meta);
    }

    .icon {
        width: 14px;
        height: 14px;
        margin-right: 6px;
        border-radius: 3px;
        vertical-align: -2px;
    }

    /* Quiet, so that the accent colour stays for what the reader can act on. */
    .why {
        margin: 0;
        color: var(--mut);
        font-size: var(--fs-meta);
    }

    .also {
        margin: 2px 0 6px;
        color: var(--mut);
        font-size: var(--fs-meta);
    }

    .dot {
        margin: 0 4px;
    }

    .under .also {
        margin: 2px 0;
    }
</style>
