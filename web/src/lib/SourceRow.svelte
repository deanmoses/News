<!--
  @component

  A source on the sources page: what it is, who follows it, and a button that follows it or, once it is followed, says what
  it is to the user and opens a menu to change that
-->
<script lang="ts">
    import type { SharedSource, SourceKind, SourcePriority } from '@news/shared';
    import { searchHref } from '#lib/reading-view/place.ts';
    import SiteIcon from '#lib/reading-view/SiteIcon.svelte';
    import { followersOf, sectionsOf } from '#lib/sources.ts';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import Menu from '#lib/ui/menu/Menu.svelte';
    import MenuItem from '#lib/ui/menu/MenuItem.svelte';
    import MenuSection from '#lib/ui/menu/MenuSection.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import Row from '#lib/ui/Row.svelte';

    interface Props {
        source: SharedSource;
        /** What more there is to say of it, a line each. */
        notes?: readonly string[];
        /** Whether a change to it is on its way to the server. */
        saving: boolean;
        /** Why the last change to it was not made; null when it was. */
        refusal: string | null;
        onfollow: (following: boolean) => void;
        onprioritize: (priority: SourcePriority) => void;
    }

    const CHOICES: readonly { priority: SourcePriority; label: string }[] = [
        { priority: 'normal', label: 'Following' },
        { priority: 'favorite', label: 'Favorite' },
        { priority: 'always shown', label: 'Always shown' },
    ];
    const ITEMS: Record<SourceKind, string> = { read: 'articles', watch: 'videos', listen: 'episodes' };

    let { source, notes = [], saving, refusal, onfollow, onprioritize }: Props = $props();
    let followers = $derived(followersOf(source));
    let sections = $derived(sectionsOf(source.feedUrls));
</script>

<Row>
    <div class="source">
        <span>
            <SiteIcon icon={source.icon} />
            {#if source.site === null}
                {source.name}
            {:else}
                <a href={source.site}>{source.name}</a>
            {/if}
            {#if source.description !== null}<span class="about">{source.description}</span>{/if}
            {#if sections.length > 0}<Meta block>{sections.join(' • ')}</Meta>{/if}
            {#if followers !== ''}<Meta block>Followed by: {followers}</Meta>{/if}
            {#each notes as note (note)}<Meta block>{note}</Meta>{/each}
        </span>
        {#if source.following}
            <Menu disabled={saving} label={CHOICES.find(({ priority }) => priority === source.priority)?.label ?? ''}>
                <MenuSection>
                    {#each CHOICES as { priority, label } (priority)}
                        {@const chosen = priority === source.priority}
                        <MenuItem
                            {chosen}
                            onclick={chosen
                                ? undefined
                                : () => {
                                      onprioritize(priority);
                                  }}
                        >
                            {label}
                        </MenuItem>
                    {/each}
                </MenuSection>
                <MenuSection>
                    <MenuItem href={searchHref(source.name)} icon="search">See its {ITEMS[source.kind]}</MenuItem>
                    <MenuItem
                        icon="unfollow"
                        onclick={() => {
                            onfollow(false);
                        }}
                    >
                        Unfollow
                    </MenuItem>
                </MenuSection>
            </Menu>
        {:else}
            <Button
                disabled={saving}
                look="primary"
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
