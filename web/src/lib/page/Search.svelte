<!--
  @component

  Search over every item there has been, whatever became of it: a box with a Cancel beside it that leaves the search,
  as on an iPhone, and under them what was found, laid out as the page is: what is on the page, then the page's own
  sections, what was left out, what the reader read and what they would not, each drawn and answering as it does there.
  A section with nothing found is not shown, and the others start open, whatever was folded in the search before.
-->
<script lang="ts">
    import type { ItemState } from '@news/shared';
    import { onDestroy } from 'svelte';
    import { CLOSED, closedDays } from '#lib/page/closed.ts';
    import { closeUp } from '#lib/page/closeUp.ts';
    import ClosedDays from '#lib/page/ClosedDays.svelte';
    import Fold from '#lib/page/Fold.svelte';
    import LeftOut from '#lib/page/LeftOut.svelte';
    import Line from '#lib/page/Line.svelte';
    import type { Reading } from '#lib/page/reading.svelte.ts';

    interface Props {
        /** What searches, holds what was found, and closes or restores an item of it. */
        reading: Reading;
        /** Called when the reader leaves the search, with Cancel or Escape. */
        onclose: () => void;
    }

    let { reading, onclose }: Props = $props();
    let found = $derived(reading.found);
    /** Whether anything shows in the sections under what is on the page. */
    let hasSections = $derived(
        found !== null && (found.leftOut.length > 0 || found.read.length > 0 || found.skipped.length > 0),
    );

    // The next search starts with an empty box.
    onDestroy(() => {
        reading.seek('');
    });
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
        bind:value={() => reading.query, reading.seek}
        {@attach (node: HTMLInputElement) => {
            node.focus();
        }}
    />
    <button onclick={onclose} type="button">Cancel</button>
</div>

{#if reading.searchProblem !== null}
    <p>Couldn't search: {reading.searchProblem}</p>
{:else if found !== null}
    {#if found.isEmpty}
        <p>Nothing found.</p>
    {/if}
    <!-- Drawn afresh for each search, so that every section starts open; a close or a restore searches for the same
         words again, and leaves what the reader folded as it is. -->
    {#key found.words}
        {#if found.items.length > 0}
            <ul {@attach closeUp}>
                {#each found.items as item (item.id)}
                    <Line
                        does="clear"
                        link={item.link}
                        onswipe={async (state: ItemState) => reading.clear(item, state)}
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
            <LeftOut groups={found.leftOut} onclear={reading.clear} open />
        {/if}
        {#each CLOSED as { state, label } (state)}
            {#if found[state].length > 0}
                <Fold {label} open>
                    <ClosedDays days={closedDays([], found[state])} onrestore={reading.restore} />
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
