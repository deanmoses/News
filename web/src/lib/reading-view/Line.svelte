<!--
  @component

  One item as a line of a compact list: the tabs' own list, what was left out, what was closed and what a search found.
  Each answers the same way, which Swipe.svelte sees to: a swipe, or the round buttons a mouse's hover shows, does what
  the list is for, and a click anywhere opens the article. A trial's page lists what it would change the same way, but
  nothing there can be closed, and an open from there is not recorded: looking a trial over is not reading.
-->
<script lang="ts">
    import { opening } from './opening.ts';
    import type { Day, ItemState, Place, SourceKind } from '@news/shared';
    import type { Snippet } from 'svelte';
    import { displayDate } from '#lib/dates.ts';
    import Meta from '#lib/ui/Meta.svelte';
    import Kind from './Kind.svelte';
    import ReadBy from './ReadBy.svelte';
    import Swipe from './Swipe.svelte';

    interface Props {
        /** The item's id, by which an open of it is recorded. */
        id: string;
        link: string;
        title: string;
        source: string;
        publishedOn: Day;
        /** Its kind, where the list holds every kind and so marks a video and a podcast; left out in a tab. */
        kind?: SourceKind | undefined;
        /** The usernames of those the user follows who have read it. */
        readBy: readonly string[];
        /**
         * What a swipe does: `clear` marks the item read or not, by its direction; `restore` restores it either way.
         * Without it the line only opens the article, by its headline.
         */
        does?: 'clear' | 'restore' | undefined;
        /**
         * Called once the item has slid away, with the direction's meaning, `read` or `skipped`, which swipe.ts
         * decides. It answers whether it did what was asked; a line it did not springs back.
         */
        onswipe?: ((state: ItemState, place: Place) => Promise<boolean>) | undefined;
        /** What else the line says under its title. */
        children?: Snippet | undefined;
    }

    let { id, link, title, source, publishedOn, kind, readBy, does, onswipe, children }: Props = $props();
    let date = $derived(displayDate(publishedOn));
    let opens = $derived(opening(id, link));
</script>

<li>
    <div>
        {#if does === undefined || onswipe === undefined}
            <a href={opens.href} target={opens.target}>{title}</a>
        {:else}
            <a {...opens}>{title}</a>
        {/if}
        <span class="source">
            <Meta>
                {#if kind !== undefined}<Kind {kind} />{/if}{source} · {date}
            </Meta>
        </span>
        <ReadBy usernames={readBy} />
        {@render children?.()}
    </div>
    {#if does !== undefined && onswipe !== undefined}
        <Swipe {does} {id} {link} {onswipe} shape="line" />
    {/if}
</li>

<style>
    li {
        margin: 0 0 4px;
        padding: 6px 8px;
        border-radius: var(--radius-m);
        font-size: var(--fs-text);
        break-inside: avoid;
        overflow-wrap: anywhere;
    }

    @media (hover: hover) {
        a:hover {
            text-decoration: underline;
            text-decoration-color: var(--acc);
        }
    }

    /* A source and its date move to the next line as one, and break only when a line of their own is too short for them. */
    .source {
        display: inline-block;
    }
</style>
