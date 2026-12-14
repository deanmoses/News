<!--
  @component

  What the reader has closed, read or not, collapsed: one list to scan, the latest first, with a quiet heading for each
  day. It is fetched when first opened, a hundred at a time. Swiping an item either way puts it back on the page, as
  does the button a mouse's hover shows.
-->
<script lang="ts">
    import type { ClosedItem } from '@news/shared';
    import { goto } from '$app/navigation';
    import { untrack } from 'svelte';
    import { errorText } from '#lib/auth/api.ts';
    import { displayDate } from '#lib/dates.ts';
    import { loadClosed } from '#lib/page/api.ts';
    import { closedDays } from '#lib/page/closed.ts';
    import Line from '#lib/page/Line.svelte';

    interface Props {
        /** What was closed since the page loaded, the latest first. */
        recent: ClosedItem[];
        /** The page as last fetched: when it is fetched again, so is this list, if it has been opened. */
        fetched: unknown;
        /** Puts an item back on the page, answering whether it did. */
        onputback: (item: ClosedItem) => Promise<boolean>;
    }

    const THIS_YEAR = new Date().getFullYear();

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
                <Line
                    does="back"
                    link={item.link}
                    mark={item.state}
                    onswipe={() => void putBack(item)}
                    publishedOn={item.publishedOn}
                    source={item.source}
                    title={item.title}
                />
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

    p {
        margin: 8px 16px;
        color: var(--mut);
        font-size: 12px;
    }

    .more {
        margin: 4px 16px 8px;
        padding: 6px 0;
        border: 0;
        background: none;
        color: var(--mut);
        font: inherit;
        font-size: 14px;
        cursor: pointer;
    }

    .more:hover:enabled {
        color: var(--fg);
        text-decoration: underline;
    }
</style>
