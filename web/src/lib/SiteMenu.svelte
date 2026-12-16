<!--
  @component

  The menu at the top right of every page a user reads or sets up from: a link to each of the pages behind the reading
  view, and logging out
-->
<script lang="ts">
    import { logOut } from '#lib/auth/passkeys.ts';
    import { errorText } from '#lib/http.ts';
    import { PAGES, type PageHref } from '#lib/pages.ts';
    import Menu from '#lib/ui/menu/Menu.svelte';
    import MenuItem from '#lib/ui/menu/MenuItem.svelte';
    import MenuSection from '#lib/ui/menu/MenuSection.svelte';

    interface Props {
        /** The page showing, when it is one of those in the menu. */
        current?: PageHref | undefined;
    }

    let { current }: Props = $props();
    let isLeaving = $state(false);
    let refusal = $state<string | null>(null);

    /** Logs out and loads the login page afresh, which leaves nothing of the user's in memory. */
    async function leave(): Promise<void> {
        isLeaving = true;
        refusal = null;
        try {
            await logOut();
            location.assign('/login');
        } catch (error) {
            refusal = errorText(error);
            isLeaving = false;
        }
    }
</script>

<nav aria-label="Pages">
    <Menu icon="menu" label="Menu">
        <MenuSection>
            {#each PAGES as { href, label, icon } (href)}
                <MenuItem current={href === current} {href} {icon}>{label}</MenuItem>
            {/each}
        </MenuSection>
        <MenuSection>
            <MenuItem icon="logout" onclick={isLeaving ? undefined : () => void leave()} stays>
                {isLeaving ? 'Logging out…' : 'Log out'}
            </MenuItem>
            {#if refusal !== null}
                <li class="refusal" role="alert">{refusal}</li>
            {/if}
        </MenuSection>
    </Menu>
</nav>

<style>
    .refusal {
        max-width: 240px;
        padding: 4px 12px 8px;
        color: var(--no);
        font-size: var(--fs-meta);
    }
</style>
