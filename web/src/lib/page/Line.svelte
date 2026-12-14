<!--
  @component

  One item as a line of a compact list: the page's own list, what was left out, and what was closed. Each answers the
  same way: a swipe, or the round buttons a mouse's hover shows, does what the list is for, and a click anywhere opens
  the article.
-->
<script lang="ts">
    import type { ItemState } from '@news/shared';
    import type { Snippet } from 'svelte';
    import { displayDate } from '#lib/dates.ts';
    import { type SwipeLabels, swipe } from './swipe.ts';

    interface Props {
        link: string;
        title: string;
        source: string;
        /** A calendar day, as `2026-12-07`. */
        publishedOn: string;
        /** What the reader did with the item, shown before its title in the list of what was closed. */
        mark?: ItemState | undefined;
        /** What a swipe does: `clear` marks the item read or not, by its direction; `back` puts it back either way. */
        does: 'clear' | 'back';
        /** Called once the item has slid away, with the direction's meaning: `read` for right, `skipped` for left. */
        onswipe: (state: ItemState) => void;
        /** What else the line says under its title. */
        children?: Snippet | undefined;
    }

    /** A swipe either way means the same when it puts an item back. */
    const PUT_BACK: SwipeLabels = { read: '↩  Put back', skipped: '↩  Put back' };
    const MARKS = { read: { sign: '✓', label: 'Read' }, skipped: { sign: '✕', label: 'Not read' } } as const;

    let { link, title, source, publishedOn, mark, does, onswipe, children }: Props = $props();
    let date = $derived(displayDate(publishedOn, new Date().getFullYear()));
</script>

<li class:back={does === 'back'} {@attach swipe(link, onswipe, does === 'back' ? PUT_BACK : undefined)}>
    <div>
        {#if mark !== undefined}
            <span class="mark" aria-label={MARKS[mark].label} role="img" title={MARKS[mark].label}>
                {MARKS[mark].sign}
            </span>
        {/if}
        <a href={link} target="_blank">{title}</a>
        <span class="meta">{source} · {date}</span>
        {@render children?.()}
    </div>
    <div class="actions">
        {#if does === 'back'}
            <button aria-label="Put back" data-clear="read" title="Put back" type="button">↩</button>
        {:else}
            <button aria-label="I've read it" data-clear="read" title="I've read it" type="button">✓</button>
            <button aria-label="Won't read" data-clear="skipped" title="Won't read" type="button">✕</button>
        {/if}
    </div>
    <div class="swipe" data-swipe="read"></div>
</li>

<style>
    li {
        position: relative;
        margin: 0 0 4px;
        padding: 6px 8px;
        border-radius: 8px;
        font-size: 14px;
        cursor: pointer;
        user-select: none;
        break-inside: avoid;

        /* Vertical scrolling stays the browser's; a sideways drag is the swipe. */
        touch-action: pan-y;
    }

    a:hover {
        text-decoration: underline;
        text-decoration-color: var(--acc);
    }

    .meta {
        color: var(--mut);
        font-size: 12px;
    }

    .mark {
        display: inline-block;
        width: 16px;
        color: var(--mut);
        font-size: 12px;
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
        font-weight: 600;
        font-size: 22px;
        line-height: 1;
        opacity: 0;
        pointer-events: none;
    }

    /* Putting an item back is the same either way, so it keeps the one colour. */
    li:not(.back) .swipe:global([data-swipe='skipped']) {
        background: var(--no);
    }

    /* The buttons float at the right edge without taking layout space. Their backdrop lets clicks through, so a link
       beneath it still works. */
    .actions {
        position: absolute;
        inset: 0 0 0 auto;
        display: none;
        gap: 10px;
        align-items: center;
        padding: 0 14px 0 56px;
        border-radius: inherit;
        background: linear-gradient(to right, transparent, var(--bg) 44px);
        pointer-events: none;
    }

    button {
        width: 40px;
        height: 40px;
        border: 1.5px solid var(--tint);
        border-radius: 50%;
        background: var(--card);
        color: var(--tint);
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
        pointer-events: auto;
    }

    button:hover {
        background: var(--tint);
        color: #ffffff;
    }

    [data-clear='read'] {
        --tint: var(--ok);
    }

    [data-clear='skipped'] {
        --tint: var(--no);
    }

    @media (hover: hover) {
        li:hover .actions {
            display: flex;
        }
    }

    /* Once the item is being swiped the buttons are in the way of what the swipe shows. */
    li:global([data-swiping]) .actions {
        display: none;
    }
</style>
