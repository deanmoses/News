<!--
  @component

  One item on the page, in one of three shapes: a card with a large image, a row with a thumbnail, or a line in the
  compact list. Swiping it, or its ✓ and ✕ buttons, clears it; a click anywhere on it opens the article.
-->
<script lang="ts">
    import type { ItemState, PageItem } from '@news/shared';
    import { displayDate } from '#lib/dates.ts';
    import { swipe } from './swipe.ts';

    interface Props {
        item: PageItem;
        shape: 'card' | 'row' | 'line';
        /** Called once the item has slid away, with what the reader meant. */
        onclear: (state: ItemState) => void;
    }

    /** What marks a version of the story that is not an article. */
    const MARKS = { read: '', watch: '▶ ', listen: '🎧 ' } as const;

    let { item, shape, onclear }: Props = $props();
    /** Whether the image failed to load, as it does from a site that refuses requests from other pages. */
    let broken = $state(false);
    let date = $derived(displayDate(item.publishedOn, new Date().getFullYear()));

    function onImageError(): void {
        broken = true;
    }
</script>

{#snippet picture()}
    <a class="picture" href={item.link} rel="noopener noreferrer" tabindex="-1" target="_blank">
        {#if item.image !== null && !broken}
            <img alt="" loading="lazy" onerror={onImageError} referrerpolicy="no-referrer" src={item.image} />
        {/if}
    </a>
{/snippet}

{#snippet meta()}
    <div class="meta">
        {#if item.icon !== null}<img class="icon" alt="" src={item.icon} />{/if}{item.source} · {date}
    </div>
{/snippet}

{#snippet title()}
    <a href={item.link} rel="noopener noreferrer" target="_blank">{item.title}</a>
{/snippet}

{#snippet also()}
    {#if item.also.length > 0}
        <p class="also">
            Also:
            {#each item.also as version, index (version.link)}
                {#if index > 0}<span class="dot">·</span>{/if}
                <a href={version.link} rel="noopener noreferrer" target="_blank">
                    {MARKS[version.tab]}{version.source}
                </a>
            {/each}
        </p>
    {/if}
{/snippet}

<!-- The scorer's line on what the piece offers, which it leaves empty when the feed told it too little to say. -->
{#snippet why()}
    {#if item.why !== ''}<p class="why">{item.why}</p>{/if}
{/snippet}

{#snippet actions()}
    <div class="actions">
        <button class="read" aria-label="I've read it" data-clear="read" title="I've read it" type="button">✓</button>
        <button class="skip" aria-label="I won't read it" data-clear="skipped" title="I won't read it" type="button">
            ✕
        </button>
    </div>
    <div class="swipe" data-swipe="read"></div>
{/snippet}

{#if shape === 'card'}
    <div class="item card" {@attach swipe(item.link, onclear)}>
        {@render picture()}
        <div class="pad">
            {@render meta()}
            <h2>{@render title()}</h2>
            {@render also()}
            <p>{item.summary}</p>
            {@render why()}
            {@render actions()}
        </div>
    </div>
{:else if shape === 'row'}
    <div class="item row" class:square={item.tab === 'listen'} {@attach swipe(item.link, onclear)}>
        {@render picture()}
        <div>
            {@render meta()}
            <h3>{@render title()}</h3>
            {@render also()}
            {@render why()}
        </div>
        {@render actions()}
    </div>
{:else}
    <li class="item line" {@attach swipe(item.link, onclear)}>
        <div>
            {@render title()}
            <span class="meta">{item.source} · {date}</span>
            {@render also()}
            {@render why()}
        </div>
        {@render actions()}
    </li>
{/if}

<style>
    .item {
        position: relative;
        cursor: pointer;
        user-select: none;

        /* Vertical scrolling stays the browser's; a sideways drag is the swipe. */
        touch-action: pan-y;
    }

    .card {
        display: flex;
        flex-direction: column;
        overflow: hidden;
        border: 1px solid var(--line);
        border-radius: 12px;
        background: var(--card);
    }

    .row {
        display: grid;
        grid-template-columns: 120px 1fr;
        gap: 14px;
        align-items: center;
        padding: 12px;
        border-bottom: 1px solid var(--line);
        border-radius: 8px;
    }

    .row.square {
        grid-template-columns: 80px 1fr;
    }

    .line {
        margin: 0 0 4px;
        padding: 6px 8px;
        border-radius: 8px;
        font-size: 14px;
        break-inside: avoid;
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
        border-radius: 6px;
    }

    .row.square .picture {
        width: 80px;
    }

    .pad {
        display: flex;
        flex: 1;
        flex-direction: column;
        padding: 14px 16px 12px;
    }

    h2 {
        margin: 6px 0 8px;
        font:
            600 20px / 1.25 ui-serif,
            Georgia,
            serif;
    }

    h3 {
        margin: 2px 0 4px;
        font:
            600 17px / 1.3 ui-serif,
            Georgia,
            serif;
    }

    p {
        margin: 0 0 8px;
        font-size: 14px;
    }

    .also a {
        text-decoration: underline;
        text-underline-offset: 2px;
    }

    h2 a:hover,
    h3 a:hover,
    .line a:hover {
        text-decoration: underline;
        text-decoration-color: var(--acc);
    }

    .also a:hover {
        color: var(--fg);
    }

    .meta {
        color: var(--mut);
        font-size: 12px;
    }

    .icon {
        width: 14px;
        height: 14px;
        margin-right: 6px;
        border-radius: 3px;
        vertical-align: -2px;
    }

    .why {
        margin: 0;
        color: var(--acc);
        font-size: 13px;
    }

    .also {
        margin: 2px 0 6px;
        color: var(--mut);
        font-size: 12px;
    }

    .dot {
        margin: 0 4px;
    }

    .line .also {
        margin: 2px 0;
    }

    /* What a swipe shows over the item: the colour and words of what letting go would mean. */
    .swipe {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: inherit;
        background: var(--ok);
        color: #ffffff;
        font:
            600 22px / 1 -apple-system,
            system-ui,
            sans-serif;
        opacity: 0;
        pointer-events: none;
    }

    .swipe:global([data-swipe='skipped']) {
        background: var(--no);
    }

    /* The ✓ and ✕ buttons float at the right edge without taking layout space. Their backdrop lets clicks through, so
       a link beneath it still works. */
    .actions {
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        display: none;
        gap: 10px;
        align-items: center;
        padding: 0 14px 0 56px;
        border-radius: inherit;
        background: linear-gradient(to right, transparent, var(--bg) 44px);
        pointer-events: none;
    }

    .card .actions {
        top: auto;
        padding: 12px 14px 12px 56px;
        background: linear-gradient(to right, transparent, var(--card) 44px);
    }

    .actions button {
        width: 52px;
        height: 52px;
        border: 1.5px solid var(--line);
        border-radius: 50%;
        background: var(--card);
        font-size: 24px;
        line-height: 1;
        cursor: pointer;
        pointer-events: auto;
    }

    .line .actions button {
        width: 40px;
        height: 40px;
        font-size: 18px;
    }

    .actions .read {
        border-color: var(--ok);
        color: var(--ok);
    }

    .actions .skip {
        border-color: var(--no);
        color: var(--no);
    }

    .actions .read:hover {
        background: var(--ok);
        color: #ffffff;
    }

    .actions .skip:hover {
        background: var(--no);
        color: #ffffff;
    }

    @media (hover: hover) {
        .item:hover .actions {
            display: flex;
        }
    }

    /* Once the item is being swiped the buttons are in the way of what the swipe shows. */
    .item:global([data-swiping]) .actions {
        display: none;
    }
</style>
