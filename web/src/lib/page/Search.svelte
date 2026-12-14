<!--
  @component

  Search over every item there has been, whatever became of it: a box with a Cancel beside it that leaves the search,
  as on an iPhone, and under them what was found, as lines that answer as the page's do. An item still open swipes away
  read or not; one already closed swipes back.
-->
<script lang="ts">
    import type { ClosedItem, Found, FoundItem, ItemState } from '@news/shared';
    import { goto } from '$app/navigation';
    import { errorText } from '#lib/auth/api.ts';
    import Line from '#lib/page/Line.svelte';
    import { findItems } from '#lib/page/api.ts';
    import type { Closable } from '#lib/page/closed.ts';

    interface Props {
        /** How many times the reader has closed or put back an item: what was found is fetched again when it changes. */
        writes: number;
        /** Closes an item still open, with what the reader meant, answering whether it did. */
        onclear: (item: Closable, state: ItemState) => Promise<boolean>;
        /** Puts a closed item back, answering whether it did. */
        onputback: (item: ClosedItem) => Promise<boolean>;
        /** Called when the reader leaves the search, with Cancel or Escape. */
        onclose: () => void;
    }

    /** How long the reader has to stop typing before the search runs. */
    const PAUSE_MS = 250;
    /** The fewest characters the server will search for. */
    const QUERY_MIN = 2;

    let { writes, onclear, onputback, onclose }: Props = $props();
    let query = $state('');
    /** What the latest search found; null before there has been one, and while the box holds too little to search. */
    let found = $state<Found | null>(null);
    let problem = $state<string | null>(null);

    $effect(() => {
        const words = query.trim();
        if (words.length < QUERY_MIN) {
            found = null;
            problem = null;
            return undefined;
        }
        // Read here so that a close or a put back searches again.
        const stamp = writes;
        const timer = setTimeout(() => void run(words, stamp), PAUSE_MS);
        return () => {
            clearTimeout(timer);
        };
    });

    /** Searches for `words`, and shows the answer unless the reader has typed or acted since. */
    async function run(words: string, stamp: number): Promise<void> {
        let answer: Found | null;
        try {
            answer = await findItems(words);
        } catch (error) {
            problem = errorText(error);
            return;
        }
        if (answer === null) {
            await goto('/login');
            return;
        }
        if (words !== query.trim() || stamp !== writes) {
            return;
        }
        found = answer;
        problem = null;
    }

    async function act(item: FoundItem, direction: ItemState): Promise<boolean> {
        return item.state === null
            ? onclear(item, direction)
            : onputback({ ...item, state: item.state, closedAt: new Date().toISOString() });
    }

    /** What a line says of an item that is not on the page, or would not be if it were put back. */
    function note(item: FoundItem): string {
        if (item.standing === 'leftOut') {
            return `Left out · ${item.reason}`;
        }
        return item.standing === 'faded' ? 'No longer on the page' : '';
    }
</script>

<div class="box">
    <input
        aria-label="Search every item"
        autocapitalize="off"
        autocomplete="off"
        enterkeyhint="search"
        onkeydown={(event) => {
            if (event.key === 'Escape') {
                onclose();
            }
        }}
        placeholder="Search everything"
        type="search"
        bind:value={query}
        {@attach (node: HTMLInputElement) => {
            node.focus();
        }}
    />
    <button onclick={onclose} type="button">Cancel</button>
</div>

{#if problem !== null}
    <p>Couldn't search: {problem}</p>
{:else if found !== null}
    {#if found.items.length === 0}
        <p>Nothing found.</p>
    {/if}
    <ul>
        <!-- A line that was swiped has slid away, and what became of the item is part of its key, so the next answer
             draws it afresh. -->
        {#each found.items as item (`${item.id} ${item.state ?? 'open'}`)}
            <Line
                does={item.state === null ? 'clear' : 'back'}
                link={item.link}
                mark={item.state ?? undefined}
                onswipe={async (direction: ItemState) => act(item, direction)}
                publishedOn={item.publishedOn}
                source={item.source}
                title={item.title}
            >
                {#if note(item) !== ''}<div class="note">{note(item)}</div>{/if}
            </Line>
        {/each}
    </ul>
    {#if found.more}
        <p>There are more. Add a word to narrow it.</p>
    {/if}
{/if}

<style>
    /* 16px or more, or the iPhone zooms the page in when the box is tapped. */
    .box {
        display: flex;
        gap: 4px;
        align-items: center;
        margin-bottom: 20px;
    }

    input {
        flex: 1;
        min-width: 0;
        padding: 10px 14px;
        border: 1px solid var(--line);
        border-radius: 9px;
        background: var(--card);
        color: var(--fg);
        font: inherit;
        font-size: 17px;
    }

    input:focus {
        border-color: var(--acc);
        outline: none;
    }

    /* As tall as the box, so that it is as easy to hit. */
    button {
        align-self: stretch;
        padding: 0 10px;
        border: 0;
        background: none;
        color: var(--acc);
        font: inherit;
        font-size: 17px;
        cursor: pointer;
    }

    ul {
        margin: 0;
        padding: 0;
        list-style: none;

        /* An item slid aside by a swipe must not widen the page. */
        overflow-x: clip;
    }

    .note {
        margin-top: 2px;
        color: var(--mut);
        font-size: 13px;
    }

    p {
        margin: 24px 8px;
        color: var(--mut);
        font: italic 16px var(--serif);
    }
</style>
