<!--
  @component

  A button that is an icon alone, as in a header. What it does is said by its tooltip and to a screen reader, and a phone
  shows neither, so use it only for an icon that everyone knows
-->
<script lang="ts">
    import Icon from './Icon.svelte';
    import type { IconName } from './icons.ts';

    interface Props {
        icon: IconName;
        /** What it does. */
        label: string;
        /** Whether what it turns on is on, for one that turns something on and off. */
        pressed?: boolean | undefined;
        /** Whether what it opens is open, for one that opens something. */
        expanded?: boolean | undefined;
        /** The id of the popover it opens and closes. */
        popovertarget?: string | undefined;
        onclick?: (() => void) | undefined;
    }

    let { icon, label, pressed, expanded, popovertarget, onclick }: Props = $props();
</script>

<button
    aria-expanded={expanded}
    aria-label={label}
    aria-pressed={pressed}
    {onclick}
    {popovertarget}
    title={label}
    type="button"
>
    <Icon name={icon} />
</button>

<style>
    button {
        display: flex;
        position: relative;
        padding: 5px 14px;
        border: 0;
        border-radius: var(--radius-s);
        background: none;
        color: var(--mut);
        cursor: pointer;
    }

    /* As tall to a thumb as 44px, which it is not to the eye. */
    button::after {
        position: absolute;
        inset: -7px 0;
        content: '';
    }

    button:is([aria-pressed='true'], [aria-expanded='true']) {
        background: var(--tile);
        color: var(--fg);
    }

    @media (hover: hover) {
        button:not([aria-pressed='true'], [aria-expanded='true']):hover {
            background: var(--hover);
            color: var(--fg);
        }
    }

    @media (width < 420px) {
        button {
            padding-inline: 10px;
        }
    }
</style>
