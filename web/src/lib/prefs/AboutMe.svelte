<!--
  @component

  The section for the text about the user, which opens to be edited where it is. Emptying it takes it away
-->
<script lang="ts">
    import { API } from '@news/shared';
    import { errorText, ok, send } from '#lib/http.ts';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import Note from '#lib/ui/Note.svelte';
    import TextField from '#lib/ui/TextField.svelte';
    import { changed } from './changed.svelte.ts';

    interface Props {
        /** The text as the server had it when the page was opened; null for none. */
        about: string | null;
    }

    let { about }: Props = $props();
    /** The text with what the user has done since. */
    let text = $derived(about);
    let draft = $state('');
    let isEditing = $state(false);
    let isSaving = $state(false);
    let refusal = $state<string | null>(null);

    function edit(): void {
        draft = text ?? '';
        refusal = null;
        isEditing = true;
    }

    async function save(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        isSaving = true;
        refusal = null;
        try {
            const wanted = draft.trim() === '' ? null : draft.trim();
            if (wanted !== text) {
                await store(wanted);
            }
            isEditing = false;
        } catch (error) {
            refusal = errorText(error);
        }
        isSaving = false;
    }

    async function store(wanted: string | null): Promise<void> {
        const response =
            wanted === null
                ? await send('DELETE', API.settingsAbout, {})
                : await send('PUT', API.settingsAbout, { about: wanted });
        await ok(response);
        text = wanted;
        changed.record();
    }
</script>

{#snippet action()}
    {#if !isEditing}
        <Button onclick={edit}><Icon name="edit" size={16} /> {text === null ? 'Write something' : 'Edit'}</Button>
    {/if}
{/snippet}

<MaintenanceSection {action} label="About Me" open>
    {#if isEditing}
        <form onsubmit={(event) => void save(event)} {@attach changed.editing}>
            <TextField
                focused
                label="Who you are and what you want from the news"
                lines={8}
                placeholder="Where you live, what you do, who and what you care about, what you have had enough of."
                bind:value={draft}
            />
            {#if refusal !== null}<Note bad>{refusal}</Note>{/if}
            <div class="buttons">
                <Button
                    disabled={isSaving}
                    onclick={() => {
                        isEditing = false;
                    }}
                >
                    Cancel
                </Button>
                <Button disabled={isSaving} look="primary" submit>Done</Button>
            </div>
        </form>
    {:else}
        {#if text === null}
            <Note>You have said nothing about yourself yet.</Note>
        {:else}
            <div class="about">{text}</div>
        {/if}
    {/if}
</MaintenanceSection>

<style>
    /* The user's own words, with the paragraphs they wrote them in. */
    .about {
        white-space: pre-line;
        overflow-wrap: anywhere;
    }

    .buttons {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
        margin-top: 12px;
    }
</style>
