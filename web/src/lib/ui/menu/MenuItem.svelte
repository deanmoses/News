<!--
  @component

  One line of a menu, an icon and words: a link when it is given an address, and otherwise a button. Choosing it closes
  the menu. One of a choice has a tick after its words when it is the one chosen
-->
<script lang="ts">
    import type { Snippet } from 'svelte';
    import Icon from '../Icon.svelte';
    import type { IconName } from '../icons.ts';
    import { getMenu } from './context.ts';

    interface Props {
        /** One without leaves its place empty, so that the words of a menu line up. */
        icon?: IconName | undefined;
        /** Whether it is the one chosen, for one of a choice. */
        chosen?: boolean | undefined;
        /** Where it goes, for one that is a link. */
        href?: string | undefined;
        /** Whether it is a link to the page showing. Choosing it then only closes the menu. */
        current?: boolean;
        /** Whether the menu stays open, for a button that has more to say there once pressed. */
        stays?: boolean;
        onclick?: (() => void) | undefined;
        children: Snippet;
    }

    let { icon, chosen, href, current = false, stays = false, onclick, children }: Props = $props();
    const menu = getMenu();

    function choose(event: MouseEvent): void {
        if (current) {
            event.preventDefault();
        }
        if (!stays) {
            menu.close();
        }
        onclick?.();
    }
</script>

{#snippet line()}
    {#if icon !== undefined}
        <Icon name={icon} />
    {:else}
        <span class="none"></span>
    {/if}
    <span class="words">{@render children()}</span>
    {#if chosen}<Icon name="accept" />{/if}
{/snippet}

<li>
    {#if href === undefined}
        <button aria-pressed={chosen} onclick={choose} type="button">{@render line()}</button>
    {:else}
        <a aria-current={current ? 'page' : undefined} {href} onclick={choose}>{@render line()}</a>
    {/if}
</li>

<style>
    a,
    button {
        display: flex;
        gap: 12px;
        align-items: center;
        width: 100%;
        min-height: 44px;
        padding: 6px 12px;
        border: 0;
        border-radius: var(--radius-s);
        background: none;
        color: var(--fg);
        font: inherit;
        text-align: start;
        cursor: pointer;
    }

    [aria-current='page'] {
        background: var(--tile);
        font-weight: 600;
    }

    /* As wide as an icon, so that the words line up. */
    .none {
        flex: none;
        width: 20px;
    }

    /* They take the room there is, which puts the tick of the one chosen at the far edge. */
    .words {
        flex: 1;
    }

    @media (hover: hover) {
        :is(a, button):not([aria-current='page']):hover {
            background: var(--hover);
        }
    }

    /* A mouse needs less room than a thumb. */
    @media (pointer: fine) {
        a,
        button {
            min-height: 38px;
        }
    }
</style>
