<!--
  @component

  The box on the sources page that a user pastes a site's URL into, to be told what there is to follow there. What is found
  is the page's to show, under the box, as `children`
-->
<script lang="ts">
    import { API, FOUND_SOURCES, type FoundSource } from '@news/shared';
    import type { Snippet } from 'svelte';
    import * as valibot from 'valibot';
    import { errorText, okJson, post } from '#lib/http.ts';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import Button from '#lib/ui/Button.svelte';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import Note from '#lib/ui/Note.svelte';
    import SearchBox from '#lib/ui/SearchBox.svelte';

    interface Props {
        /** Given what was found, or nothing as a search begins. */
        onfound: (found: FoundSource[]) => void;
        children: Snippet;
    }

    let { onfound, children }: Props = $props();
    let url = $state('');
    let finding = $state(false);
    let refusal = $state<string | null>(null);

    async function find(event: SubmitEvent): Promise<void> {
        event.preventDefault();
        if (url.trim() === '') {
            return;
        }
        finding = true;
        refusal = null;
        onfound([]);
        try {
            const answer = await okJson(await post(API.findSources, { url }));
            onfound(valibot.parse(FOUND_SOURCES, answer).found);
        } catch (error) {
            refusal = errorText(error);
        }
        finding = false;
    }
</script>

<MaintenanceSection label="Add by URL">
    <form onsubmit={(event) => void find(event)}>
        <SearchBox isUrl label="URL of website or feed" bind:value={url} />
        <Button disabled={finding} submit>{finding ? 'Finding…' : 'Find'}</Button>
    </form>
    {#if refusal !== null}<Note bad>{refusal}</Note>{/if}
    <div class="found">{@render children()}</div>
    <Note>Or <InlineLink href="/sources/import">import an OPML file</InlineLink> from another app.</Note>
    <Note>Or <InlineLink href="/assistant">ask an AI</InlineLink> to suggest news sources.</Note>
</MaintenanceSection>

<style>
    form {
        display: flex;
        gap: 10px;
        align-items: center;
    }

    .found {
        margin: 14px 0;
    }
</style>
