<!--
  @component

  All Sources: every source that anyone here follows, by kind and with who follows it, each with a button that follows it
  or stops. One that everybody has stopped stays until the page is next opened, so that the button can be pressed again
-->
<script lang="ts">
    import { API, type SharedSource } from '@news/shared';
    import { followersOf, keyOf, matching } from '#lib/all-sources.ts';
    import { errorText, ok, send } from '#lib/http.ts';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import { newcomer } from '#lib/newcomer.svelte.ts';
    import SourcesPage from '#lib/SourcesPage.svelte';
    import StartReading from '#lib/StartReading.svelte';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import Row from '#lib/ui/Row.svelte';
    import SearchBox from '#lib/ui/SearchBox.svelte';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
    /** Whether the user follows each source they have pressed the button of, since the list was read. */
    const changed = $state<Record<string, boolean>>({});
    let sources = $derived(
        data.sources.map((source) => ({ ...source, following: changed[keyOf(source)] ?? source.following })),
    );
    let query = $state('');
    let kinds = $derived(matching(sources, query));
    let saving = $state<string | null>(null);
    let refusal = $state<{ key: string; text: string } | null>(null);

    async function follow(source: SharedSource): Promise<void> {
        const key = keyOf(source);
        const { name, kind, following } = source;
        saving = key;
        refusal = null;
        try {
            await ok(await send(following ? 'DELETE' : 'PUT', `${API.settingsSources}/following`, { name, kind }));
            changed[key] = !following;
            if (!following) {
                newcomer.follow();
            }
        } catch (error) {
            refusal = { key, text: errorText(error) };
        }
        saving = null;
    }
</script>

<svelte:head><title>All Sources</title></svelte:head>

<SourcesPage current="/sources/all">
    {#snippet intro()}
        All news sources that people on this site follow.
    {/snippet}

    {#if sources.length === 0}
        <Note>Nobody follows anything yet.</Note>
    {:else}
        <div class="search"><SearchBox label="Search sources and people" bind:value={query} /></div>
        {#if kinds.length === 0}
            <Note>Nothing found.</Note>
        {/if}
    {/if}
    {#each kinds as { kind, label, sources: its } (kind)}
        <MaintenanceSection icon={kind} {label}>
            <ul>
                {#each its as source (keyOf(source))}
                    {@const key = keyOf(source)}
                    {@const followers = followersOf(source)}
                    <Row>
                        <div class="source">
                            <span>
                                {#if source.site === null}
                                    {source.name}
                                {:else}
                                    <a href={source.site}>{source.name}</a>
                                {/if}
                                {#if source.description !== null}<span class="about">{source.description}</span>{/if}
                                {#if followers !== ''}<Meta block>Followed by: {followers}</Meta>{/if}
                            </span>
                            <Button
                                disabled={saving === key}
                                look={source.following ? 'secondary' : 'primary'}
                                onclick={() => void follow(source)}
                            >
                                <Icon name={source.following ? 'unfollow' : 'follow'} size={17} />
                                {source.following ? 'Unfollow' : 'Follow'}
                            </Button>
                        </div>
                        {#if refusal?.key === key}
                            <Note bad>{refusal.text}</Note>
                        {/if}
                    </Row>
                {/each}
            </ul>
        </MaintenanceSection>
    {/each}
</SourcesPage>
<StartReading />

<style>
    .search {
        margin-bottom: 28px;
    }

    .source {
        display: flex;
        gap: 16px;
        align-items: center;
        justify-content: space-between;
    }

    .about {
        display: block;
        font-size: var(--fs-text);
    }

    @media (hover: hover) {
        a:hover {
            color: var(--acc);
        }
    }
</style>
