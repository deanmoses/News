<!--
  @component

  Search over every item there has been, whatever became of it: a box with a Cancel beside it that leaves the search,
  as on an iPhone, and under them what was found, laid out as the page is: what is on the page, then the page's own
  sections, what was left out, what the reader read and what they would not, each drawn and answering as it does there.
  A section with nothing found is not shown, and the others start open, whatever was folded in the search before.
-->
<script lang="ts">
    import type { ClosedItem, Found, ItemState } from '@news/shared';
    import { goto } from '$app/navigation';
    import { errorText } from '#lib/http.ts';
    import { findItems } from '#lib/page/api.ts';
    import { CLOSED, type Closable, closedDays } from '#lib/page/closed.ts';
    import ClosedDays from '#lib/page/ClosedDays.svelte';
    import Fold from '#lib/page/Fold.svelte';
    import LeftOut from '#lib/page/LeftOut.svelte';
    import Line from '#lib/page/Line.svelte';

    interface Props {
        /** How many times the reader has closed or restored an item: what was found is fetched again when it changes. */
        writes: number;
        /** Closes an item still open, with what the reader meant, answering whether it did. */
        onclear: (item: Closable, state: ItemState) => Promise<boolean>;
        /** Restores a closed item, answering whether it did. */
        onrestore: (item: ClosedItem) => Promise<boolean>;
        /** Called when the reader leaves the search, with Cancel or Escape. */
        onclose: () => void;
    }

    /** How long the reader has to stop typing before the search runs. */
    const PAUSE_MS = 250;
    /** The fewest characters the server will search for. */
    const QUERY_MIN = 2;

    let { writes, onclear, onrestore, onclose }: Props = $props();
    let query = $state('');
    /** What the latest search found, with the words it was for; null before there has been one, and while the box holds too little to search. */
    let found = $state<(Found & { words: string }) | null>(null);
    let problem = $state<string | null>(null);
    /** Whether anything was found in the sections under what is on the page. */
    let hasSections = $derived(
        found !== null && (found.leftOut.length > 0 || found.read.length > 0 || found.skipped.length > 0),
    );

    $effect(() => {
        const words = query.trim();
        if (words.length < QUERY_MIN) {
            found = null;
            problem = null;
            return undefined;
        }
        // Read here so that a close or a restore searches again.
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
        found = { ...answer, words };
        problem = null;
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
    {#if found.items.length === 0 && !hasSections}
        <p>Nothing found.</p>
    {/if}
    <!-- Drawn afresh for each search, so that every section starts open; a close or a restore searches for the same
         words again, and leaves what the reader folded as it is. -->
    {#key found.words}
        {#if found.items.length > 0}
            <ul>
                {#each found.items as item (item.id)}
                    <Line
                        does="clear"
                        link={item.link}
                        onswipe={async (state: ItemState) => onclear(item, state)}
                        publishedOn={item.publishedOn}
                        source={item.source}
                        title={item.title}
                    />
                {/each}
            </ul>
        {/if}
        {#if found.items.length > 0 && hasSections}
            <hr />
        {/if}
        {#if found.leftOut.length > 0}
            <LeftOut groups={found.leftOut} {onclear} open />
        {/if}
        {#each CLOSED as { state, label } (state)}
            {#if found[state].length > 0}
                <Fold {label} open>
                    <ClosedDays days={closedDays([], found[state])} {onrestore} />
                </Fold>
            {/if}
        {/each}
    {/key}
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
        border-radius: var(--radius-m);
        background: var(--card);
        color: var(--fg);
        font: inherit;
        font-size: var(--fs-body);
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
        font-size: var(--fs-body);
        cursor: pointer;
    }

    ul {
        /* An item slid aside by a swipe must not widen the page. */
        overflow-x: clip;
    }

    /* The sections under what is on the page are set off from it as they are on the page. */
    hr {
        margin: 36px 0 20px;
        border: 0;
        border-top: 1px solid var(--line);
    }

    p {
        margin: 24px 8px;
        color: var(--mut);
        font: italic var(--fs-body) var(--serif);
    }
</style>
