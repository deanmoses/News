<!--
  @component

  The sources page, at either of its two addresses: the sources the user follows, by kind and then by how they regard them,
  or the rest of those that anyone here follows. Both are changed the same way, and the search looks in both. A source stays
  where it is when it is changed, until the list is next opened, so that the change can be seen and undone
-->
<script lang="ts">
    import { API, type SharedSource, type SourcePriority } from '@news/shared';
    import { errorText, ok, send } from '#lib/http.ts';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import { newcomer } from '#lib/newcomer.svelte.ts';
    import SourceRow from '#lib/SourceRow.svelte';
    import { LISTS, followed, keyOf, matching, notFollowed } from '#lib/sources.ts';
    import StartReading from '#lib/StartReading.svelte';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import Note from '#lib/ui/Note.svelte';
    import SearchBox from '#lib/ui/SearchBox.svelte';

    interface Props {
        /** Every source, as the server had them when the list was opened. */
        sources: SharedSource[];
        /** Which list is showing: what the user follows, or the rest. */
        following: boolean;
    }

    let { sources, following }: Props = $props();
    /** Whether the user follows each source they have followed or stopped since, by its key. */
    const follows = $state<Record<string, boolean>>({});
    /** The priority of each they have given one since, by its name, since all of a name have the same. */
    const priorities = $state<Record<string, SourcePriority>>({});
    let query = $state('');
    let saving = $state<string | null>(null);
    let refusal = $state<{ key: string; text: string } | null>(null);

    let isSearch = $derived(query.trim() !== '');
    let listed = $derived(following ? followed(sources) : notFollowed(sources));
    let kinds = $derived(isSearch ? matching(sources, query) : listed);
    /** Whether there is, or was when the list was opened, something in both lists to choose between. */
    let hasBoth = $derived(
        [true, false].every((side) => [...sources, ...sources.map(asNow)].some((source) => source.following === side)),
    );

    /** The source with what the user has done since. */
    function asNow(source: SharedSource): SharedSource {
        return {
            ...source,
            following: follows[keyOf(source)] ?? source.following,
            priority: priorities[source.name] ?? source.priority,
        };
    }

    /** Sends a change to a source, and has `done` show it once it is made. */
    async function change(
        source: SharedSource,
        request: { method: 'PUT' | 'DELETE'; path: string; body: object },
        done: () => void,
    ): Promise<void> {
        const key = keyOf(source);
        saving = key;
        refusal = null;
        try {
            await ok(await send(request.method, `${API.settingsSources}/${request.path}`, request.body));
            done();
        } catch (error) {
            refusal = { key, text: errorText(error) };
        }
        saving = null;
    }

    async function follow(source: SharedSource, wanted: boolean): Promise<void> {
        const { name, kind } = source;
        const request = { method: wanted ? 'PUT' : 'DELETE', path: 'following', body: { name, kind } } as const;
        await change(source, request, () => {
            follows[keyOf(source)] = wanted;
            if (wanted) {
                newcomer.follow();
            }
        });
    }

    async function prioritize(source: SharedSource, priority: SourcePriority): Promise<void> {
        const { name } = source;
        await change(source, { method: 'PUT', path: 'priority', body: { name, priority } }, () => {
            priorities[name] = priority;
        });
    }
</script>

{#snippet tabs()}
    {#each LISTS as list (list.href)}
        <a
            aria-current={!isSearch && list.following === following ? 'page' : undefined}
            href={list.href}
            onclick={() => {
                query = '';
            }}
        >
            {list.label}
        </a>
    {/each}
{/snippet}

<svelte:head><title>Sources</title></svelte:head>

<MaintenancePage current="/sources" tabs={hasBoth ? tabs : undefined}>
    {#snippet intro()}
        {following && sources.length > 0
            ? 'Your news comes from these sources.'
            : 'News sources that people on this site follow.'}
    {/snippet}

    {#if sources.length === 0}
        <Note>Nobody follows anything yet.</Note>
    {:else}
        <div class="search"><SearchBox label="Search sources and people" bind:value={query} /></div>
        {#if kinds.length === 0}
            <Note>Nothing found.</Note>
        {/if}
    {/if}
    {#each kinds as { kind, label, groups } (kind)}
        <MaintenanceSection icon={kind} {label}>
            {#each groups as group (group.label)}
                {#if group.label !== null}<h3>{group.label}</h3>{/if}
                <ul>
                    {#each group.sources as source (keyOf(source))}
                        {@const key = keyOf(source)}
                        <SourceRow
                            onfollow={(wanted: boolean) => void follow(source, wanted)}
                            onprioritize={(priority: SourcePriority) => void prioritize(source, priority)}
                            refusal={refusal?.key === key ? refusal.text : null}
                            saving={saving === key}
                            source={asNow(source)}
                        />
                    {/each}
                </ul>
            {/each}
        </MaintenanceSection>
    {/each}
    <Note>To follow a source that isn't here, <InlineLink href="/assistant">talk to an AI</InlineLink>.</Note>
</MaintenancePage>
<StartReading />

<style>
    .search {
        margin-bottom: 28px;
    }

    h3 {
        margin: 16px 0 8px;
        color: var(--mut);
        font-weight: 600;
        font-size: var(--fs-meta);
    }
</style>
