<!--
  @component

  The sources page, at either of its two addresses: the sources the user follows, by kind and then by how they regard them,
  or where they add more, by URL or from the rest of those that anyone here follows or added for others. Each list has its own search, and a
  source is changed the same way wherever it shows. It stays where it is when it is changed, until the list is next opened,
  so that the change can be seen and undone
-->
<script lang="ts">
    import type { FoundSource, SharedSource, SourceKind } from '@news/shared';
    import AddByUrl from '#lib/AddByUrl.svelte';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import { saveFile, sourcesFile } from '#lib/opml.ts';
    import { SourceChanges } from '#lib/source-changes.svelte.ts';
    import SourceRow from '#lib/SourceRow.svelte';
    import { followed, matching, notFollowed, PRIORITY_ICONS } from '#lib/sources.ts';
    import StartReading from '#lib/StartReading.svelte';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import Menu from '#lib/ui/menu/Menu.svelte';
    import MenuItem from '#lib/ui/menu/MenuItem.svelte';
    import MenuSection from '#lib/ui/menu/MenuSection.svelte';
    import Note from '#lib/ui/Note.svelte';
    import SearchBox from '#lib/ui/SearchBox.svelte';

    interface Props {
        /** Every source, as the server had them when the list was opened. */
        sources: SharedSource[];
        /** Which is showing: what the user follows, or where they add more. */
        following: boolean;
    }

    let { sources, following }: Props = $props();
    const changes = new SourceChanges();
    /** What is at the URL the user pasted. */
    let found = $state.raw<FoundSource[]>([]);
    let query = $state('');
    /** Which kinds of what the user follows are unfolded. */
    const isOpen = $state<Record<SourceKind, boolean>>({ read: true, watch: true, listen: true });

    let listed = $derived(sources.filter((source) => source.following === following));
    let isSearch = $derived(query.trim() !== '');
    let all = $derived(following ? followed(sources) : notFollowed(sources));
    let kinds = $derived(isSearch ? matching(listed, query) : all);
    /** Whether the user follows anything, or did when the page was opened. Until then there is nothing to go back to. */
    let hasOwn = $derived(sources.some((source) => source.following) || changes.hasFollowed);

    /** What the user follows now, which is what an export holds. */
    let own = $derived(sources.map((source) => changes.asNow(source)).filter((source) => source.following));

    let title = $derived(following ? 'Sources' : 'Add Sources');
    let wayBack = $derived(hasOwn ? back : undefined);

    /** A search unfolds what it finds, and what was folded before it is again after. */
    function setOpen(kind: SourceKind, open: boolean | undefined): void {
        if (!isSearch && open !== undefined) {
            isOpen[kind] = open;
        }
    }

    function notesOf({ latest, stopped }: FoundSource): string[] {
        return [
            ...(latest.length === 0 ? [] : [`Latest: ${latest.join(' • ')}`]),
            ...(stopped ? ['You stopped following this'] : []),
        ];
    }
</script>

{#snippet yours()}
    Your news comes from these sources.
    <span class="priorities">
        <span><Icon name={PRIORITY_ICONS.favorite} inline size={15} /> Favorite: ranks its stories higher.</span>
        <span>
            <Icon name={PRIORITY_ICONS['always shown']} inline size={15} /> Always shown: show all stories even if they match
            dislikes.
        </span>
    </span>
{/snippet}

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
    <SourceRow {changes} {notes} {onfollow} {source} />
{/snippet}

<svelte:head><title>{title}</title></svelte:head>

<MaintenancePage action={following ? add : undefined} current="/sources" intro={following ? yours : wayBack} {title}>
    {#if !following}
        <AddByUrl
            onfound={(its: FoundSource[]) => {
                found = its;
            }}
        >
            <ul>
                {#each found as each (each.source.feedUrl)}
                    {@render row(
                        each.source,
                        (wanted) => void changes.follow(each.source, wanted, each.add),
                        notesOf(each),
                    )}
                {/each}
            </ul>
        </AddByUrl>
    {/if}
    {#if listed.length > 0}
        {#if !following}<h2>Add from sources already in system</h2>{/if}
        <div class="search">
            <SearchBox label={following ? 'Search my sources' : 'Search news sources'} bind:value={query} />
        </div>
        {#if kinds.length === 0}
            <Note>Nothing found.</Note>
        {/if}
    {/if}
    {#each kinds as { kind, label, groups } (kind)}
        <MaintenanceSection
            icon={kind}
            {label}
            bind:open={
                () => (following ? isSearch || isOpen[kind] : undefined),
                (open) => {
                    setOpen(kind, open);
                }
            }
        >
            {#each groups as group (group.label)}
                {#if group.label !== null}<h3>
                        {#if group.icon !== undefined}<Icon name={group.icon} inline size={15} />{/if}
                        {group.label}
                    </h3>{/if}
                <ul>
                    {#each group.sources as source (source.feedUrl)}
                        {@render row(source, (wanted) => void changes.follow(source, wanted))}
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

    /* In the paragraph the page's frame draws, a line each. */
    .priorities {
        display: grid;
        margin-top: 10px;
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
