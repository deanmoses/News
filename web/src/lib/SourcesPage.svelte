<!--
  @component

  The sources page, at either of its two addresses: the sources the user follows, by kind and then by how they regard them,
  or where they add more, by URL or from the rest of those that anyone here follows. Each list has its own search, and a
  source is changed the same way wherever it shows. It stays where it is when it is changed, until the list is next opened,
  so that the change can be seen and undone
-->
<script lang="ts">
    import { API, type FoundSource, type SharedSource, type SourcePriority } from '@news/shared';
    import AddByUrl from '#lib/AddByUrl.svelte';
    import { errorText, ok, send } from '#lib/http.ts';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import { newcomer } from '#lib/newcomer.svelte.ts';
    import { saveFile, sourcesFile } from '#lib/opml.ts';
    import SourceRow from '#lib/SourceRow.svelte';
    import { followed, keyOf, matching, notFollowed } from '#lib/sources.ts';
    import StartReading from '#lib/StartReading.svelte';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import Menu from '#lib/ui/menu/Menu.svelte';
    import MenuItem from '#lib/ui/menu/MenuItem.svelte';
    import MenuSection from '#lib/ui/menu/MenuSection.svelte';
    import Note from '#lib/ui/Note.svelte';
    import SearchBox from '#lib/ui/SearchBox.svelte';

    /** A change to a source, as the Worker is asked for it. */
    interface Request {
        method: 'POST' | 'PUT' | 'DELETE';
        /** What comes after the address of the sources' operations. */
        path: string;
        body: object;
    }

    interface Props {
        /** Every source, as the server had them when the list was opened. */
        sources: SharedSource[];
        /** Which is showing: what the user follows, or where they add more. */
        following: boolean;
    }

    let { sources, following }: Props = $props();
    /** Whether the user follows each source they have followed or stopped since, by its key. */
    const follows = $state<Record<string, boolean>>({});
    /** The priority of each they have given one since, by its name, since all of a name have the same. */
    const priorities = $state<Record<string, SourcePriority>>({});
    /** What is at the URL the user pasted. */
    let found = $state.raw<FoundSource[]>([]);
    let query = $state('');
    let saving = $state<string | null>(null);
    let refusal = $state<{ key: string; text: string } | null>(null);

    let listed = $derived(sources.filter((source) => source.following === following));
    let isSearch = $derived(query.trim() !== '');
    let all = $derived(following ? followed(sources) : notFollowed(sources));
    let kinds = $derived(isSearch ? matching(listed, query) : all);
    /** Whether the user follows anything, or did when the page was opened. Until then there is nothing to go back to. */
    let hasOwn = $derived(sources.some((source) => source.following) || Object.values(follows).includes(true));

    /** What the user follows now, which is what an export holds. */
    let own = $derived(sources.map((source) => asNow(source)).filter((source) => source.following));

    let wayBack = $derived(hasOwn ? back : undefined);

    /** The source with what the user has done since. */
    function asNow(source: SharedSource): SharedSource {
        return {
            ...source,
            following: follows[keyOf(source)] ?? source.following,
            priority: priorities[source.name] ?? source.priority,
        };
    }

    /** Sends a change to a source, and has `done` show it once it is made. */
    async function change(source: SharedSource, request: Request, done: () => void): Promise<void> {
        const key = keyOf(source);
        saving = key;
        refusal = null;
        try {
            await ok(await send(request.method, `${API.settingsSources}${request.path}`, request.body));
            done();
        } catch (error) {
            refusal = { key, text: errorText(error) };
        }
        saving = null;
    }

    /** Sends what follows or stops a source, and has the page show it once it is made. */
    async function setFollows(source: SharedSource, wanted: boolean, request: Request): Promise<void> {
        await change(source, request, () => {
            follows[keyOf(source)] = wanted;
            if (wanted) {
                newcomer.follow();
            }
        });
    }

    async function follow(source: SharedSource, wanted: boolean): Promise<void> {
        const { name, kind } = source;
        const method = wanted ? 'PUT' : 'DELETE';
        await setFollows(source, wanted, { method, path: '/following', body: { name, kind } });
    }

    /** Follows or stops one found at a URL. The first time, its one feed is added, or turned on again. */
    async function followFound({ source, add, stoppedId }: FoundSource, wanted: boolean): Promise<void> {
        if (!wanted || follows[keyOf(source)] !== undefined) {
            await follow(source, wanted);
        } else if (stoppedId === null) {
            await setFollows(source, true, { method: 'POST', path: '', body: add });
        } else {
            await setFollows(source, true, { method: 'DELETE', path: `/${String(stoppedId)}/inactive`, body: {} });
        }
    }

    function notesOf({ latest, stoppedId }: FoundSource): string[] {
        return [
            ...(latest.length === 0 ? [] : [`Latest: ${latest.join(' • ')}`]),
            ...(stoppedId === null ? [] : ['You stopped following this']),
        ];
    }

    async function prioritize(source: SharedSource, priority: SourcePriority): Promise<void> {
        const { name } = source;
        await change(source, { method: 'PUT', path: '/priority', body: { name, priority } }, () => {
            priorities[name] = priority;
        });
    }
</script>

{#snippet yours()}Your news comes from these sources.{/snippet}

{#snippet back()}<InlineLink href="/sources">‹ Sources</InlineLink>{/snippet}

{#snippet add()}
    <div class="actions">
        {#if own.length > 0}
            <Menu icon="more" label="More">
                <MenuSection>
                    <MenuItem icon="sources" onclick={() => void saveFile(sourcesFile(own, null))}>Export all</MenuItem>
                    {#if new Set(own.map(({ kind }) => kind)).size > 1 && own.some(({ kind }) => kind === 'listen')}
                        <MenuItem icon="listen" onclick={() => void saveFile(sourcesFile(own, 'listen'))}>
                            Export podcasts only
                        </MenuItem>
                    {/if}
                </MenuSection>
            </Menu>
        {/if}
        <Button href="/sources/add" look="primary"><Icon name="follow" size={17} /> Add</Button>
    </div>
{/snippet}

{#snippet row(source: SharedSource, onfollow: (wanted: boolean) => void, notes: string[] = [])}
    {@const key = keyOf(source)}
    <SourceRow
        {notes}
        {onfollow}
        onprioritize={(priority: SourcePriority) => void prioritize(source, priority)}
        refusal={refusal?.key === key ? refusal.text : null}
        saving={saving === key}
        source={asNow(source)}
    />
{/snippet}

<svelte:head><title>Sources</title></svelte:head>

<MaintenancePage action={following ? add : undefined} current="/sources" intro={following ? yours : wayBack}>
    {#if !following}
        <AddByUrl
            onfound={(its: FoundSource[]) => {
                found = its;
            }}
        >
            <ul>
                {#each found as each (keyOf(each.source))}
                    {@render row(each.source, (wanted) => void followFound(each, wanted), notesOf(each))}
                {/each}
            </ul>
        </AddByUrl>
    {/if}
    {#if listed.length > 0}
        {#if !following}<h2>Others here follow</h2>{/if}
        <div class="search">
            <SearchBox label={following ? 'Search my sources' : "Search others' news sources"} bind:value={query} />
        </div>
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
                        {@render row(source, (wanted) => void follow(source, wanted))}
                    {/each}
                </ul>
            {/each}
        </MaintenanceSection>
    {/each}
</MaintenancePage>
<StartReading />

<style>
    .actions {
        display: flex;
        flex: none;
        gap: 8px;
        align-items: center;
    }

    .search {
        margin-bottom: 28px;
    }

    h2 {
        margin: 0 0 12px;
        font-size: var(--fs-title);
    }

    h3 {
        margin: 16px 0 8px;
        color: var(--mut);
        font-weight: 600;
        font-size: var(--fs-meta);
    }
</style>
