<!--
  @component

  The preferences page: what the user has said that their news is chosen by, which is the text about them, what they
  like and what they dislike, in the order of each list. It only shows them; they are changed over MCP. What the scorer
  is not told is left out: a like whose last day has passed, and any like's note
-->
<script lang="ts">
    import { momentOf, type Dislike, type Like } from '@news/shared';
    import { displayDate, localDay } from '#lib/dates.ts';
    import { KINDS } from '#lib/kinds.ts';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import Row from '#lib/ui/Row.svelte';
    import type { PageProps } from './$types';

    const LIST = new Intl.ListFormat('en-US');

    let { data }: PageProps = $props();
    const today = localDay(momentOf(new Date()));
    let likes = $derived(data.likes.filter(({ endsOn }) => endsOn === null || endsOn >= today));

    /** The kinds of item a preference is for, when it is not for all: "articles and videos only". */
    function only(kinds: Like['kinds']): string | null {
        const labels = KINDS.filter(({ kind }) => (kinds ?? []).includes(kind)).map(({ label }) => label.toLowerCase());
        return labels.length === 0 || labels.length === KINDS.length ? null : `${LIST.format(labels)} only`;
    }
</script>

<svelte:head><title>Preferences</title></svelte:head>

{#snippet row({ name, description, kinds }: Like | Dislike, until: string | null)}
    <Row>
        {name}
        {#if until !== null}
            <Meta>• {until}</Meta>
        {/if}
        {#if only(kinds) !== null}
            <Meta>• {only(kinds)}</Meta>
        {/if}
        <p class="description">{description}</p>
    </Row>
{/snippet}

<MaintenancePage current="/prefs">
    {#snippet intro()}
        Your news is chosen by the information below. To manage it, <InlineLink href="/assistant">
            talk to an AI
        </InlineLink>.
    {/snippet}

    <MaintenanceSection label="About Me" open>
        {#if data.about === null}
            <Note>You have said nothing about yourself yet.</Note>
        {:else}
            <div class="about">{data.about}</div>
        {/if}
    </MaintenanceSection>

    <MaintenanceSection icon="like" label="Likes" open={false}>
        {#if likes.length === 0}
            <Note>You have named no likes yet.</Note>
        {:else}
            <Note>Most liked first.</Note>
        {/if}
        <ul>
            {#each likes as like (like.id)}
                {@render row(like, like.endsOn === null ? null : `until ${displayDate(like.endsOn)}`)}
            {/each}
        </ul>
    </MaintenanceSection>

    <MaintenanceSection icon="dislike" label="Dislikes" open={false}>
        {#if data.dislikes.length === 0}
            <Note>You have named no dislikes yet.</Note>
        {:else}
            <Note>Most disliked last.</Note>
        {/if}
        <ul>
            {#each data.dislikes as dislike (dislike.id)}
                {@render row(dislike, null)}
            {/each}
        </ul>
    </MaintenanceSection>
</MaintenancePage>

<style>
    /* The user's own words, with the paragraphs they wrote them in. */
    .about {
        white-space: pre-line;
        overflow-wrap: anywhere;
    }

    .description {
        margin-top: 2px;
        color: var(--mut);
        font-size: var(--fs-text);
    }
</style>
