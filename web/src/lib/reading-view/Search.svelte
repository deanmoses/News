<!--
  @component

  Search over every item there has been, whatever became of it: a box with a Cancel beside it that leaves the search,
  as on an iPhone, and under them what was found, laid out as the reading view is: what made the cut, then the same
  sections, what was left out, what the user read and what they would not, each drawn and answering as it does there.
  A section with nothing found is not shown, and the others start open, whatever was folded in the search before.
-->
<script lang="ts">
    import type { ItemState } from '@news/shared';
    import { CLOSED, type Closable, closedDays } from '#lib/reading-view/closed.ts';
    import { closeUp } from '#lib/reading-view/closeUp.ts';
    import ClosedDays from '#lib/reading-view/ClosedDays.svelte';
    import Fold from '#lib/reading-view/Fold.svelte';
    import LeftOut from '#lib/reading-view/LeftOut.svelte';
    import Line from '#lib/reading-view/Line.svelte';
    import Place from '#lib/reading-view/Place.svelte';
    import type { Reading } from '#lib/reading-view/reading.svelte.ts';

    interface Props {
        /** What searches, holds what was found, and closes or restores an item of it. */
        reading: Reading;
        /** Called with what the box holds each time the user changes it. */
        ontype: (query: string) => void;
        /** Called when the user leaves the search, with Cancel or Escape. */
        onclose: () => void;
    }

    let { reading, ontype, onclose }: Props = $props();
    let found = $derived(reading.found);
    /** Whether anything shows in the sections under what made the cut. */
    let hasSections = $derived(
        found !== null && (found.leftOut.length > 0 || found.read.length > 0 || found.skipped.length > 0),
    );
</script>

<div class="box">
    <input
        aria-label="Search every story"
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
        bind:value={() => reading.query, ontype}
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
    <Place place="search">
        <!-- Drawn afresh for each search, so that every section starts open; a close or a restore searches for the same
             words again, and leaves what the user folded as it is. -->
        {#key found.words}
            {#if found.items.length > 0}
                <ul {@attach closeUp}>
                    {#each found.items as item (item.id)}
                        <Line
                            does="clear"
                            kind={item.tab}
                            link={item.link}
                            onswipe={async (state: ItemState) => reading.clear(item, state, 'search')}
                            publishedOn={item.publishedOn}
                            readBy={item.readBy}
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
                <LeftOut
                    groups={found.leftOut}
                    mixed
                    onclear={async (item: Closable, state: ItemState) => reading.clear(item, state, 'search')}
                />
            {/if}
            {#each CLOSED as { state, label } (state)}
                {#if found[state].length > 0}
                    <Fold {label} place="closed">
                        <ClosedDays days={closedDays([], found[state])} mixed onrestore={reading.restore} />
                    </Fold>
                {/if}
            {/each}
        {/key}
    </Place>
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

    /* The sections under what made the cut are set off from it as they are under the tabs. */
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

    /* The box has room under it already. */
    .box + p {
        margin-top: 4px;
    }

    @media (hover: hover) {
        button:hover {
            text-decoration: underline;
        }
    }
</style>
