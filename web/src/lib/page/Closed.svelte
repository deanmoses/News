<!--
  @component

  What the reader has closed, read or not, collapsed: one list to scan, the latest first, with a quiet heading for each
  day. It is fetched when first opened, a hundred at a time. Swiping an item either way puts it back on the page, as
  does the "put back" that shows beside it under a mouse.
-->
<script lang="ts">
    import type { ClosedItem } from '@news/shared';
    import { goto } from '$app/navigation';
    import { untrack } from 'svelte';
    import { errorText } from '#lib/auth/api.ts';
    import { displayDate } from '#lib/dates.ts';
    import { loadClosed } from '#lib/page/api.ts';
    import { closedDays } from '#lib/page/closed.ts';
    import { swipe } from '#lib/page/swipe.ts';

    interface Props {
        /** What was closed since the page loaded, the latest first. */
        recent: ClosedItem[];
        /** The page as last fetched: when it is fetched again, so is this list, if it has been opened. */
        fetched: unknown;
        /** Puts an item back on the page, answering whether it did. */
        onputback: (item: ClosedItem) => Promise<boolean>;
    }

    const THIS_YEAR = new Date().getFullYear();
    /** A swipe either way means the same here. */
    const PUT_BACK = { read: 'Put back', skipped: 'Put back' } as const;

    let { recent, fetched, onputback }: Props = $props();
    /** What the server answered; null until the list is first opened. */
    let loaded = $state<ClosedItem[] | null>(null);
    /** What to ask for to get the items closed before those loaded; null when there are none. */
    let next = $state<string | null>(null);
    let loading = $state(false);
    let problem = $state<string | null>(null);
    /** How many times putting an item back has failed. Its row has slid away by then, so the rows are drawn again. */
    let failures = $state(0);
    let days = $derived(closedDays(recent, loaded ?? []));

    // Runs again whenever the page is fetched again, which is what reading `fetched` is for.
    $effect(() => {
        if (fetched !== undefined && untrack(() => loaded !== null)) {
            void load(null);
        }
    });

    /** Fetches the items closed before `before`, or the latest ones, which replace what is loaded. */
    async function load(before: string | null): Promise<void> {
        loading = true;
        problem = null;
        try {
            const answer = await loadClosed(before);
            if (answer === null) {
                await goto('/login');
                return;
            }
            loaded = before === null ? answer.items : [...(loaded ?? []), ...answer.items];
            ({ next } = answer);
        } catch (error) {
            problem = errorText(error);
        } finally {
            loading = false;
        }
    }

    async function putBack(item: ClosedItem): Promise<void> {
        if (await onputback(item)) {
            loaded = (loaded ?? []).filter((other) => other.id !== item.id);
        } else {
            failures += 1;
        }
    }
</script>

<details
    class="all"
    ontoggle={(event) => {
        if (event.currentTarget.open && loaded === null && !loading) {
            void load(null);
        }
    }}
>
    <summary>Closed</summary>
    {#each days as { day, items } (day)}
        <h3>{displayDate(day, THIS_YEAR)}</h3>
        <ul>
            {#each items as item (`${item.id} ${String(failures)}`)}
                <li {@attach swipe(null, () => void putBack(item), PUT_BACK)}>
                    {#if item.state === 'read'}
                        <span class="mark" aria-label="Read" role="img" title="Read">✓</span>
                    {:else}
                        <span class="mark" aria-label="Not read" role="img" title="Not read">✕</span>
                    {/if}
                    <a href={item.link} target="_blank">{item.title}</a>
                    <span class="meta">{item.source} · {displayDate(item.publishedOn, THIS_YEAR)}</span>
                    <button class="back" data-clear="read" type="button">put back</button>
                    <div class="swipe" data-swipe="read"></div>
                </li>
            {/each}
        </ul>
    {/each}
    {#if problem !== null}
        <p>Couldn't load these: {problem}</p>
    {:else if loading && loaded === null}
        <p>Loading…</p>
    {:else if loaded !== null && days.length === 0}
        <p>Nothing closed yet.</p>
    {/if}
    {#if next !== null}
        {@const before = next}
        <button class="more" disabled={loading} onclick={() => void load(before)} type="button">More</button>
    {/if}
</details>

<style>
    .all {
        padding: 8px 0;
        border-bottom: 1px solid var(--line);

        /* An item slid aside by a swipe must not widen the page. */
        overflow-x: clip;
    }

    /* A day's heading is quiet, so that the eye runs down the headlines. */
    h3 {
        margin: 14px 8px 2px;
        color: var(--mut);
        font-weight: 400;
        font-size: 12px;
    }

    summary {
        cursor: pointer;
    }

    .all > summary {
        font-weight: 600;
    }

    ul {
        margin: 0;
        padding-left: 0;
        list-style: none;
    }

    li {
        position: relative;
        padding: 6px 8px;
        border-radius: 8px;
        font-size: 14px;
        user-select: none;

        /* Vertical scrolling stays the browser's; a sideways drag is the swipe. */
        touch-action: pan-y;
    }

    /* What a swipe shows over the item, as on the page: here either direction puts it back. */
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
        font-size: 16px;
        line-height: 1;
        opacity: 0;
        pointer-events: none;
    }

    li a:hover {
        text-decoration: underline;
        text-decoration-color: var(--acc);
    }

    .mark {
        display: inline-block;
        width: 16px;
        color: var(--mut);
        font-size: 12px;
    }

    .meta,
    p {
        color: var(--mut);
        font-size: 12px;
    }

    p {
        margin: 8px 16px;
    }

    button {
        border: 0;
        background: none;
        color: var(--mut);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    button:hover:enabled {
        color: var(--fg);
        text-decoration: underline;
    }

    /* "put back" shows only under a mouse, or when the keyboard reaches it; touch has the swipe. */
    .back {
        display: none;
        margin-left: 6px;
        padding: 0;
        opacity: 0;
    }

    @media (hover: hover) {
        .back {
            display: inline;
        }

        li:hover .back,
        .back:focus-visible {
            opacity: 1;
        }
    }

    /* Once the item is being swiped the button is in the way of what the swipe shows. */
    li:global([data-swiping]) .back {
        opacity: 0;
    }

    .more {
        margin: 4px 16px 8px;
        padding: 6px 0;
        font-size: 14px;
    }
</style>
