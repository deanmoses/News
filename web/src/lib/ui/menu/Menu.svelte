<!--
  @component

  A button that drops down a menu. In it go MenuSections, and in those MenuItems:

      <Menu icon="menu" label="Menu">
          <MenuSection>
              <MenuItem href="/people" icon="people">People</MenuItem>
          </MenuSection>
      </Menu>

  One without an icon has its label on the button, with an arrow, as for a choice whose button says what is chosen, and
  with the icon of what is chosen where that has one.

  It is a popover, so the browser itself puts it over everything else, closes it on Escape, gives the focus back to the
  button and tells a screen reader what opens what. To a screen reader it is a button and a list of links, not the `menu`
  role, which is for the commands of an application and takes Tab away
-->
<script lang="ts">
    import type { Snippet } from 'svelte';
    import Button from '../Button.svelte';
    import Icon from '../Icon.svelte';
    import IconButton from '../IconButton.svelte';
    import type { IconName } from '../icons.ts';
    import { setMenu } from './context.ts';
    import { menuKeys } from './keys.ts';

    interface Props {
        icon?: IconName | undefined;
        /** What the button is called. */
        label: string;
        /** An icon before the label, for a button with words on it. */
        labelIcon?: IconName | undefined;
        /** Whether a button with words on it cannot be pressed. */
        disabled?: boolean;
        children: Snippet;
    }

    let { icon, label, labelIcon, disabled = false, children }: Props = $props();
    const id = $props.id();
    let popover = $state<HTMLElement>();
    let isOpen = $state(false);

    setMenu({ close: () => popover?.hidePopover() });
</script>

<div class="menu" {@attach menuKeys}>
    {#if icon === undefined}
        <Button {disabled} expanded={isOpen} popovertarget={id}>
            {#if labelIcon !== undefined}<Icon name={labelIcon} size={17} />{/if}
            {label}
            <Icon name="down" size={15} />
        </Button>
    {:else}
        <IconButton expanded={isOpen} {icon} {label} popovertarget={id} />
    {/if}
    <div
        bind:this={popover}
        {id}
        class="popover"
        ontoggle={({ newState }) => {
            isOpen = newState === 'open';
        }}
        popover="auto"
    >
        <button
            class="outside"
            aria-hidden="true"
            popovertarget={id}
            popovertargetaction="hide"
            tabindex="-1"
            type="button"
        ></button>
        <div class="panel">{@render children()}</div>
    </div>
</div>

<style>
    /* The scope keeps each menu to its own button when a page has several. */
    .menu {
        flex: none;
        anchor-name: --menu;
        anchor-scope: --menu;
    }

    /* Only a place under the button, its right edge on the button's, and above it where there is more room there. It has to
       be told to compare the two: it shrinks to fit, so it never runs out of room below. The look is the panel's. */
    .popover {
        position-anchor: --menu;
        position-area: block-end span-inline-start;
        position-try-fallbacks: flip-block;
        position-try-order: most-height;
        inset: auto;
        max-width: 100%;
        max-height: 100%;
        margin: 0;
        padding: 0;
        border: 0;
        overflow: visible;
        background: none;
        color: inherit;
    }

    .popover:popover-open {
        display: flex;
        flex-direction: column;
    }

    /* Takes a press anywhere outside the panel, which then only closes the menu. A popover alone lets it through, to open
       whatever article is there. */
    .outside {
        position: fixed;
        inset: 0;
        padding: 0;
        border: 0;
        background: none;
        cursor: default;
    }

    .panel {
        position: relative;
        min-width: 220px;
        min-height: 0;
        margin-block: 6px;
        border: 1px solid var(--line);
        border-radius: var(--radius-l);
        overflow-y: auto;
        overscroll-behavior: contain;
        background: var(--card);
        box-shadow: 0 6px 24px rgb(0 0 0 / 20%);
    }

    @media (prefers-reduced-motion: no-preference) {
        .panel {
            transform-origin: top right;
            transition:
                opacity 120ms ease-out,
                transform 120ms ease-out;
        }

        @starting-style {
            .panel {
                opacity: 0;
                transform: scale(0.96);
            }
        }
    }
</style>
