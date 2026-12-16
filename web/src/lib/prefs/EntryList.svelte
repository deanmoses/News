<!--
  @component

  The user's likes, or their dislikes: each opens to be edited where it is, and under them are a button that adds one and
  ready-made ones to start from. Likes are also put in order, by dragging or from a row's menu. Dislikes are not, since
  the scorer is told nothing by their order. Every change is saved as it is made
-->
<script lang="ts">
    import { momentOf } from '@news/shared';
    import { untrack } from 'svelte';
    import { SvelteSet } from 'svelte/reactivity';
    import { refreshAll } from '$app/navigation';
    import { displayDate, localDay } from '#lib/dates.ts';
    import { errorText } from '#lib/http.ts';
    import { KINDS } from '#lib/kinds.ts';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import Menu from '#lib/ui/menu/Menu.svelte';
    import MenuItem from '#lib/ui/menu/MenuItem.svelte';
    import MenuSection from '#lib/ui/menu/MenuSection.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import Row from '#lib/ui/Row.svelte';
    import Summary from '#lib/ui/Summary.svelte';
    import { changed } from './changed.svelte.ts';
    import { type Entry, type Fields, type What, addEntry, editEntry, orderEntries, removeEntry } from './entries.ts';
    import EntryForm from './EntryForm.svelte';
    import { moved, sortable } from './sortable.ts';
    import { SUGGESTIONS, unused } from './suggestions.ts';

    interface Props {
        what: What;
        /** The list, as the server had it when the page was opened. */
        entries: readonly Entry[];
    }

    const LIST = new Intl.ListFormat('en-US');
    const BLANK: Fields = { name: '', description: '', kinds: null };
    const today = localDay(momentOf(new Date()));

    let { what, entries }: Props = $props();
    /** The list with what the user has done since. */
    let rows = $derived(entries);
    /** The ids of those being edited, and the names of the suggestions being added. */
    const editing = new SvelteSet<number>();
    const taking = new SvelteSet<string>();
    let isAdding = $state(false);
    let refusal = $state<string | null>(null);
    let suggestions = $derived(
        unused(
            SUGGESTIONS[what],
            rows.map(({ name }) => name),
        ),
    );
    /** A user with nothing here yet is shown what there could be. */
    const startsOpen = untrack(() => entries.length === 0);
    /** Orders are saved one after another, so that the last one the user made is the one that stays. */
    let saving = Promise.resolve();

    /** What limits an entry: "until Dec 7", "articles and videos only". */
    function limitsOf({ endsOn, kinds }: Entry): string[] {
        const labels = KINDS.filter(({ kind }) => (kinds ?? []).includes(kind)).map(({ label }) => label.toLowerCase());
        return [
            ...(endsOn === undefined || endsOn === null
                ? []
                : [`${endsOn < today ? 'ended' : 'until'} ${displayDate(endsOn)}`]),
            ...(labels.length === 0 || labels.length === KINDS.length ? [] : [`${LIST.format(labels)} only`]),
        ];
    }

    async function add(fields: Fields): Promise<void> {
        const added = await addEntry(what, fields);
        rows = [...rows, added];
        changed.record();
    }

    async function edit(was: Entry, fields: Fields): Promise<void> {
        const now = await editEntry(what, was, fields);
        rows = rows.map((row) => (row.id === was.id ? now : row));
        editing.delete(was.id);
        if (now !== was) {
            changed.record();
        }
    }

    /** Does what a row's menu or a drag asks for. When it cannot be done, the list is shown as the server has it. */
    async function attempt(act: () => Promise<void>): Promise<void> {
        refusal = null;
        try {
            await act();
        } catch (error) {
            refusal = errorText(error);
            await refreshAll();
        }
    }

    async function remove(entry: Entry): Promise<void> {
        const at = rows.findIndex(({ id }) => id === entry.id);
        await attempt(async () => {
            await removeEntry(what, entry.id);
            rows = rows.filter(({ id }) => id !== entry.id);
            editing.delete(entry.id);
            changed.record({ name: entry.name, undo: async () => restore(entry, at) });
        });
    }

    /** Puts one that was removed back where it was. */
    async function restore({ id: _gone, ...fields }: Entry, at: number): Promise<void> {
        await attempt(async () => {
            const added = await addEntry(what, fields);
            rows = moved([...rows, added], rows.length, at);
            await orderEntries(what, rows);
            changed.record();
        });
    }

    function move(from: number, to: number): void {
        const order = moved(rows, from, to);
        rows = order;
        saving = saveOrder(order, saving);
    }

    /** Saves an order once the one before it is saved. */
    async function saveOrder(order: readonly Entry[], before: Promise<void>): Promise<void> {
        await before;
        await attempt(async () => {
            await orderEntries(what, order);
            changed.record();
        });
    }
</script>

{#if rows.length === 0}
    <Note>You have named no {what}s yet.</Note>
{:else if what === 'like'}
    <Note>Most liked first.</Note>
{/if}

<ul {@attach what === 'like' ? sortable(move) : undefined}>
    {#each rows as entry, index (entry.id)}
        <Row>
            {#if editing.has(entry.id)}
                <EntryForm
                    oncancel={() => {
                        editing.delete(entry.id);
                    }}
                    onremove={() => void remove(entry)}
                    onsave={async (fields: Fields) => edit(entry, fields)}
                    start={entry}
                    {what}
                />
            {:else}
                <div class="entry">
                    {#if what === 'like' && rows.length > 1}
                        <span class="handle" aria-hidden="true" data-handle><Icon name="handle" /></span>
                    {/if}
                    <button
                        class="words"
                        onclick={() => {
                            editing.add(entry.id);
                        }}
                        title="Edit"
                        type="button"
                    >
                        {entry.name}
                        {#each limitsOf(entry) as limit (limit)}<Meta>{` • ${limit}`}</Meta>{/each}
                        <span class="description">{entry.description}</span>
                    </button>
                    <Menu icon="more" label="Change {entry.name}">
                        <MenuSection>
                            <MenuItem
                                icon="edit"
                                onclick={() => {
                                    editing.add(entry.id);
                                }}
                            >
                                Edit
                            </MenuItem>
                            <MenuItem icon="remove" onclick={() => void remove(entry)}>Remove</MenuItem>
                        </MenuSection>
                        {#if what === 'like' && rows.length > 1}
                            <MenuSection>
                                {#if index > 0}
                                    <MenuItem
                                        icon="top"
                                        onclick={() => {
                                            move(index, 0);
                                        }}
                                    >
                                        Move to top
                                    </MenuItem>
                                    <MenuItem
                                        icon="raise"
                                        onclick={() => {
                                            move(index, index - 1);
                                        }}
                                    >
                                        Move up
                                    </MenuItem>
                                {/if}
                                {#if index < rows.length - 1}
                                    <MenuItem
                                        icon="lower"
                                        onclick={() => {
                                            move(index, index + 1);
                                        }}
                                    >
                                        Move down
                                    </MenuItem>
                                {/if}
                            </MenuSection>
                        {/if}
                    </Menu>
                </div>
            {/if}
        </Row>
    {/each}
</ul>
{#if refusal !== null}<Note bad>{refusal}</Note>{/if}

<div class="add">
    {#if isAdding}
        <EntryForm
            oncancel={() => {
                isAdding = false;
            }}
            onsave={async (fields: Fields) => {
                await add(fields);
                isAdding = false;
            }}
            start={BLANK}
            {what}
        />
    {:else}
        <Button
            onclick={() => {
                isAdding = true;
            }}
        >
            <Icon name="follow" size={17} /> Add a {what}
        </Button>
    {/if}
</div>

{#if suggestions.length > 0}
    <details open={startsOpen}>
        <Summary look="short">Suggestions</Summary>
        <ul>
            {#each suggestions as suggestion (suggestion.name)}
                <Row>
                    {#if taking.has(suggestion.name)}
                        <EntryForm
                            oncancel={() => {
                                taking.delete(suggestion.name);
                            }}
                            onsave={async (fields: Fields) => {
                                await add(fields);
                                taking.delete(suggestion.name);
                            }}
                            start={{ ...suggestion, kinds: null }}
                            {what}
                        />
                    {:else}
                        <div class="entry">
                            <div class="words">
                                {suggestion.name}
                                <span class="description">{suggestion.description}</span>
                            </div>
                            <Button
                                onclick={() => {
                                    taking.add(suggestion.name);
                                }}
                            >
                                <Icon name="follow" size={17} /> Add
                            </Button>
                        </div>
                    {/if}
                </Row>
            {/each}
        </ul>
    </details>
{/if}

<style>
    .entry {
        display: flex;
        gap: 10px;
        align-items: center;
    }

    /* A finger on it drags the row, and does not scroll the page. */
    .handle {
        flex: none;
        margin-left: -8px;
        padding: 10px 8px;
        color: var(--mut);
        cursor: grab;
        touch-action: none;
    }

    .words {
        flex: 1;
        min-width: 0;
        padding: 0;
        border: 0;
        background: none;
        color: inherit;
        font: inherit;
        text-align: start;
        overflow-wrap: anywhere;
    }

    button.words {
        cursor: pointer;
    }

    .description {
        display: block;
        margin-top: 2px;
        color: var(--mut);
        font-size: var(--fs-text);
    }

    .add {
        margin: 14px 0;
    }

    @media (hover: hover) {
        button.words:hover {
            color: var(--acc);
        }
    }
</style>
