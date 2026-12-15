<!--
  @component

  The preferences page: what the reader has said that their news is chosen by, which is the text about them, what they
  like and what they dislike, in the order of each list. It only shows them; they are changed over MCP. What the scorer
  is not told is left out: an interest whose last day has passed, its strength, cap and note, style rules and examples
-->
<script lang="ts">
    import { momentOf, type Exclusion, type Interest } from '@news/shared';
    import { displayDate, localDay } from '#lib/dates.ts';
    import { KINDS } from '#lib/kinds.ts';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import type { PageProps } from './$types';

    const LIST = new Intl.ListFormat('en-US');

    let { data }: PageProps = $props();
    const today = localDay(momentOf(new Date()));
    let likes = $derived(data.interests.filter(({ endsOn }) => endsOn === null || endsOn >= today));

    /** The kinds of item a preference is for, when it is not for all: "articles and videos only". */
    function only(kinds: Interest['kinds']): string | null {
        const labels = KINDS.filter(({ kind }) => (kinds ?? []).includes(kind)).map(({ label }) => label.toLowerCase());
        return labels.length === 0 || labels.length === KINDS.length ? null : `${LIST.format(labels)} only`;
    }
</script>

<svelte:head><title>Prefs</title></svelte:head>

{#snippet row({ name, description, kinds }: Interest | Exclusion, until: string | null)}
    <li>
        {name}
        {#if until !== null}
            <span class="meta">• {until}</span>
        {/if}
        {#if only(kinds) !== null}
            <span class="meta">• {only(kinds)}</span>
        {/if}
        <p>{description}</p>
    </li>
{/snippet}

<MaintenancePage current="/prefs">
    {#snippet intro()}
        Your news is chosen by the information below. To manage it, <a class="inline" href="/assistant">
            talk to an AI
        </a>.
    {/snippet}

    <MaintenanceSection label="About Me" open>
        {#if data.about === null}
            <p>You have said nothing about yourself yet.</p>
        {:else}
            <div class="about">{data.about}</div>
        {/if}
    </MaintenanceSection>

    <MaintenanceSection icon="like" label="Likes" open={false}>
        {#if likes.length === 0}
            <p>You have named no likes yet.</p>
        {:else}
            <p>Most liked first.</p>
        {/if}
        <ul class="rows">
            {#each likes as like (like.id)}
                {@render row(like, like.endsOn === null ? null : `until ${displayDate(like.endsOn)}`)}
            {/each}
        </ul>
    </MaintenanceSection>

    <MaintenanceSection icon="dislike" label="Dislikes" open={false}>
        {#if data.exclusions.length === 0}
            <p>You have named no dislikes yet.</p>
        {:else}
            <p>Most disliked last.</p>
        {/if}
        <ul class="rows">
            {#each data.exclusions as dislike (dislike.id)}
                {@render row(dislike, null)}
            {/each}
        </ul>
    </MaintenanceSection>
</MaintenancePage>

<style>
    /* The reader's own words, with the paragraphs they wrote them in. */
    .about {
        white-space: pre-line;
        overflow-wrap: anywhere;
    }

    li {
        overflow-wrap: anywhere;
    }

    li p {
        margin: 2px 0 0;
    }
</style>
