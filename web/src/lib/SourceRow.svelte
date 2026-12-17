<!--
  @component

  A source on the sources page: what it is, who follows it, and a button that follows it or, once it is followed, says what
  it is to the user and opens a menu to change that
-->
<script lang="ts">
    import { type SharedSource, type SourceKind, type SourcePriority, titleOf } from '@news/shared';
    import { searchHref } from '#lib/reading-view/place.ts';
    import SiteIcon from '#lib/reading-view/SiteIcon.svelte';
    import type { SourceChanges } from '#lib/source-changes.svelte.ts';
    import { followersOf, PRIORITY_ICONS } from '#lib/sources.ts';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import type { IconName } from '#lib/ui/icons.ts';
    import Menu from '#lib/ui/menu/Menu.svelte';
    import MenuItem from '#lib/ui/menu/MenuItem.svelte';
    import MenuSection from '#lib/ui/menu/MenuSection.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import Row from '#lib/ui/Row.svelte';

    interface Props {
        /** As the server had it when the page was opened. */
        source: SharedSource;
        /** What the user has done on the page since. */
        changes: SourceChanges;
        /** What more there is to say of it, a line each. */
        notes?: readonly string[];
        /** The look of the button that follows it: `secondary` where the page has one that follows them all. */
        followLook?: 'primary' | 'secondary';
        onfollow: (following: boolean) => void;
    }

    /** In the order of the groups a user's sources are listed in. */
    const CHOICES: readonly { priority: SourcePriority; label: string; icon?: IconName }[] = [
        { priority: 'always shown', label: 'Always shown', icon: PRIORITY_ICONS['always shown'] },
        { priority: 'favorite', label: 'Favorite', icon: PRIORITY_ICONS.favorite },
        { priority: 'normal', label: 'Following' },
    ];
    const ITEMS: Record<SourceKind, string> = { read: 'articles', watch: 'videos', listen: 'episodes' };

    let { source: given, changes, notes = [], followLook = 'primary', onfollow }: Props = $props();
    let source = $derived(changes.asNow(given));
    let saving = $derived(changes.isSaving(given));
    let refusal = $derived(changes.refusalOf(given));
    let followers = $derived(followersOf(source));
    let choice = $derived(CHOICES.find(({ priority }) => priority === source.priority));
</script>

<Row>
    <div class="source">
        <span>
            <SiteIcon icon={source.icon} />
            {#if source.site === null}
                {titleOf(source)}
            {:else}
                <a href={source.site}>{titleOf(source)}</a>
            {/if}
            {#if source.description !== null}<Meta block>{source.description}</Meta>{/if}
            {#if followers !== ''}<Meta block>Followed by: {followers}</Meta>{/if}
            {#each notes as note (note)}<Meta block>{note}</Meta>{/each}
        </span>
        {#if source.following}
            <Menu disabled={saving} label={choice?.label ?? ''} labelIcon={choice?.icon}>
                <MenuSection>
                    {#each CHOICES as { priority, label, icon } (priority)}
                        {@const chosen = priority === source.priority}
                        <MenuItem
                            {chosen}
                            {icon}
                            onclick={chosen
                                ? undefined
                                : () => {
                                      void changes.prioritize(given, priority);
                                  }}
                        >
                            {label}
                        </MenuItem>
                    {/each}
                </MenuSection>
                <MenuSection>
                    <MenuItem
                        icon="unfollow"
                        onclick={() => {
                            onfollow(false);
                        }}
                    >
                        Unfollow
                    </MenuItem>
                </MenuSection>
                <MenuSection>
                    <MenuItem href={searchHref([source.name, source.section ?? ''].join(' ').trim())} icon="search">
                        See {ITEMS[source.kind]}
                    </MenuItem>
                </MenuSection>
            </Menu>
        {:else}
            <Button
                disabled={saving}
                look={followLook}
                onclick={() => {
                    onfollow(true);
                }}
            >
                <Icon name="follow" size={17} />
                Follow
            </Button>
        {/if}
    </div>
    {#if refusal !== null}
        <Note bad>{refusal}</Note>
    {/if}
</Row>

<style>
    .source {
        display: flex;
        gap: 16px;
        align-items: center;
        justify-content: space-between;
    }

    @media (hover: hover) {
        a:hover {
            color: var(--acc);
        }
    }
</style>
