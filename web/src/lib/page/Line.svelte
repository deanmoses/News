<!--
  @component

  One item as a line of a compact list: the page's own list, what was left out, and what was closed. Each answers the
  same way, which Swipe.svelte sees to: a swipe, or the round buttons a mouse's hover shows, does what the list is for,
  and a click anywhere opens the article.
-->
<script lang="ts">
    import type { ItemState } from '@news/shared';
    import type { Snippet } from 'svelte';
    import { displayDate } from '#lib/dates.ts';
    import Swipe from './Swipe.svelte';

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
        /**
         * Called once the item has slid away, with the direction's meaning, `read` or `skipped`, which swipe.ts decides. It
         * answers whether it did what was asked; a line it did not springs back.
         */
        onswipe: (state: ItemState) => Promise<boolean>;
        /** What else the line says under its title. */
        children?: Snippet | undefined;
    }

    const STATE_MARKS = { read: { sign: '✓', label: 'Read' }, skipped: { sign: '✕', label: 'Not read' } } as const;

    let { link, title, source, publishedOn, mark, does, onswipe, children }: Props = $props();
    let date = $derived(displayDate(publishedOn));
</script>

<li>
    <div>
        {#if mark !== undefined}
            <span class="mark" aria-label={STATE_MARKS[mark].label} role="img" title={STATE_MARKS[mark].label}>
                {STATE_MARKS[mark].sign}
            </span>
        {/if}
        <a href={link} target="_blank">{title}</a>
        <span class="meta">{source} · {date}</span>
        {@render children?.()}
    </div>
    <Swipe {does} {link} {onswipe} shape="line" />
</li>

<style>
    li {
        margin: 0 0 4px;
        padding: 6px 8px;
        border-radius: var(--radius-m);
        font-size: var(--fs-text);
        break-inside: avoid;
    }

    a:hover {
        text-decoration: underline;
        text-decoration-color: var(--acc);
    }

    /* A source and its date stay together, moving to the next line as one. */
    .meta {
        color: var(--mut);
        white-space: nowrap;
        font-size: var(--fs-meta);
    }

    .mark {
        display: inline-block;
        width: 16px;
        color: var(--mut);
        font-size: var(--fs-meta);
    }
</style>
