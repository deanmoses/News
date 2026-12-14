<!--
  @component

  One of the two lists of what the reader closed, what they read or what they would not, collapsed: the latest first,
  with a quiet heading for each day. It is fetched when first opened, a hundred at a time. Swiping an item either way
  restores it, as does the button a mouse's hover shows.
-->
<script lang="ts">
    import type { ClosedItem, ItemState } from '@news/shared';
    import { goto } from '$app/navigation';
    import { untrack } from 'svelte';
    import { errorText } from '#lib/http.ts';
    import { loadClosed } from '#lib/page/api.ts';
    import { closedDays } from '#lib/page/closed.ts';
    import Fold from '#lib/page/Fold.svelte';
    import ClosedDays from '#lib/page/ClosedDays.svelte';

    interface Props {
        /** Which list this is. */
        which: ItemState;
        label: string;
        /** What was closed since the page loaded, either way, the latest first. */
        recent: ClosedItem[];
        /** How many times the page has been fetched again: when it is, so is this list, if it has been opened. */
        fetches: number;
        /** Restores an item, answering whether it did. */
        onrestore: (item: ClosedItem) => Promise<boolean>;
    }

    let { which, label, recent, fetches, onrestore }: Props = $props();
    /** What the server answered; null until the list is first opened. */
    let loaded = $state<ClosedItem[] | null>(null);
    /** What to ask for to get the items closed before those loaded; null when there are none. */
    let next = $state<string | null>(null);
    let loading = $state(false);
    let problem = $state<string | null>(null);
    let days = $derived(
        closedDays(
            recent.filter((item) => item.state === which),
            loaded ?? [],
        ),
    );

    // Runs again whenever the page is fetched again, which is what reading `fetches` is for.
    $effect(() => {
        if (fetches > 0 && untrack(() => loaded !== null)) {
            void load(null);
        }
    });

    /** Fetches the items closed before `before`, or the latest ones, which replace what is loaded. */
    async function load(before: string | null): Promise<void> {
        loading = true;
        problem = null;
        try {
            const answer = await loadClosed(which, before);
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

    async function restore(item: ClosedItem): Promise<boolean> {
        const isRestored = await onrestore(item);
        if (isRestored) {
            loaded = (loaded ?? []).filter((other) => other.id !== item.id);
        }
        return isRestored;
    }
</script>

<Fold
    {label}
    onopen={() => {
        if (loaded === null && !loading) {
            void load(null);
        }
    }}
>
    <ClosedDays {days} onrestore={restore} />
    {#if problem !== null}
        <p>Couldn't load these: {problem}</p>
    {:else if loading && loaded === null}
        <p>Loading…</p>
    {:else if loaded !== null && days.length === 0}
        <p>Nothing here yet.</p>
    {/if}
    {#if next !== null}
        {@const before = next}
        <button class="more" disabled={loading} onclick={() => void load(before)} type="button">More</button>
    {/if}
</Fold>

<style>
    p {
        margin: 8px 16px;
        color: var(--mut);
        font-size: var(--fs-meta);
    }

    .more {
        margin: 4px 16px 8px;
        padding: 6px 0;
        border: 0;
        background: none;
        color: var(--mut);
        font: inherit;
        font-size: var(--fs-text);
        cursor: pointer;
    }

    .more:hover:enabled {
        color: var(--fg);
        text-decoration: underline;
    }
</style>
