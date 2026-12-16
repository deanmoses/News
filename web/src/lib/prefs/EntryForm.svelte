<!--
  @component

  The form for one like or dislike, new or being edited. Nothing is saved until Done, and what is typed stays there when the
  server refuses it
-->
<script lang="ts">
    import { DAY, type SourceKind } from '@news/shared';
    import * as valibot from 'valibot';
    import { untrack } from 'svelte';
    import { errorText } from '#lib/http.ts';
    import { KINDS } from '#lib/kinds.ts';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import Note from '#lib/ui/Note.svelte';
    import TextField from '#lib/ui/TextField.svelte';
    import { changed } from './changed.svelte.ts';
    import type { Fields } from './entries.ts';

    interface Props {
        what: 'like' | 'dislike';
        /** What the form starts with. */
        start: Fields;
        /** Saves what the form holds, or throws why it was not. */
        onsave: (fields: Fields) => Promise<void>;
        oncancel: () => void;
        /** Removes the entry, for one that is there already. */
        onremove?: (() => void) | undefined;
    }

    let { what, start, onsave, oncancel, onremove }: Props = $props();

    const id = $props.id();
    const given = untrack(() => start);
    let name = $state(given.name);
    let description = $state(given.description);
    let kinds = $state<SourceKind[]>(given.kinds ?? KINDS.map(({ kind }) => kind));
    let endsOn = $state<string>(given.endsOn ?? '');
    let isSaving = $state(false);
    let refusal = $state<string | null>(null);

    async function save(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        if (kinds.length === 0) {
            refusal = 'Choose articles, videos or podcasts.';
            return;
        }
        isSaving = true;
        refusal = null;
        try {
            await onsave({
                name: name.trim(),
                description: description.trim(),
                // All of them is the same as not saying, and takes in any kind there is later.
                kinds:
                    kinds.length === KINDS.length
                        ? null
                        : KINDS.map(({ kind }) => kind).filter((kind) => kinds.includes(kind)),
                ...(what === 'like' ? { endsOn: endsOn === '' ? null : valibot.parse(DAY, endsOn) } : {}),
            });
        } catch (error) {
            refusal = errorText(error);
        }
        isSaving = false;
    }
</script>

<form onsubmit={(event) => void save(event)} {@attach changed.editing}>
    <TextField focused label="Name" required bind:value={name} />
    <TextField
        label={what === 'like' ? 'What you want to read about' : 'What you want left out'}
        lines={2}
        required
        bind:value={description}
    />
    <div class="limits">
        <div aria-labelledby="{id}-kinds" role="group">
            <span id="{id}-kinds" class="label">Applies to</span>
            <div class="kinds">
                {#each KINDS as { kind, label } (kind)}
                    <label class="kind"><input type="checkbox" value={kind} bind:group={kinds} /> {label}</label>
                {/each}
            </div>
        </div>
        {#if what === 'like'}
            <label>
                <span class="label">Stop looking for this after (optional)</span>
                <input type="date" bind:value={endsOn} />
            </label>
        {/if}
    </div>
    {#if refusal !== null}<Note bad>{refusal}</Note>{/if}
    <div class="buttons">
        {#if onremove !== undefined}
            <div class="apart">
                <Button disabled={isSaving} onclick={onremove}><Icon name="remove" size={16} /> Remove</Button>
            </div>
        {/if}
        <Button disabled={isSaving} onclick={oncancel}>Cancel</Button>
        <Button disabled={isSaving} look="primary" submit>Done</Button>
    </div>
</form>

<style>
    form {
        display: grid;
        gap: 12px;
    }

    /* Side by side where both fit, and else one under the other. */
    .limits {
        display: flex;
        flex-wrap: wrap;
        gap: 12px 40px;
    }

    /* As TextField has its own. */
    .label {
        display: block;
        margin-bottom: 4px;
        color: var(--mut);
        font-size: var(--fs-meta);
    }

    .kinds {
        display: flex;
        flex-wrap: wrap;
        gap: 0 20px;
        font-size: var(--fs-text);
    }

    .kind {
        display: inline-flex;
        gap: 7px;
        align-items: center;
        min-height: 36px;
    }

    [type='checkbox'] {
        width: 18px;
        height: 18px;
        margin: 0;
        accent-color: var(--ok);
    }

    /* 16px or more, or the iPhone zooms the page in when it is tapped. */
    [type='date'] {
        padding: 5px 10px;
        border: 1px solid var(--line);
        border-radius: var(--radius-m);
        background: var(--card);
        color: var(--fg);
        font: inherit;
        font-size: var(--fs-body);
    }

    .buttons {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
    }

    .apart {
        margin-right: auto;
    }
</style>
