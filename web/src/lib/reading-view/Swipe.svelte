<!--
  @component

  Makes the element it is put in swipeable, and draws what the user sees of that: the colour and words that show over
  the item as it is swiped, and the round buttons a mouse's hover shows at its right edge. A swipe, or a button, does
  what `does` says; a click anywhere else on the item opens its link.

  Put it as a direct child of the item's own element, which needs nothing else to take part.
-->
<script lang="ts">
    import type { ItemState } from '@news/shared';
    import Icon from '#lib/ui/Icon.svelte';
    import { CLOSING } from '#lib/wording.ts';
    import { hasReading, getReading } from './context.ts';
    import { type Slide, swipe } from './swipe.ts';

    interface Props {
        /** Where a click on the item goes; null for an item only its own links open. */
        link: string | null;
        /**
         * What a swipe does: `clear` marks the item read or not, by its direction; `read` marks it read one way and
         * does nothing the other; `restore` restores it either way.
         */
        does: 'clear' | 'read' | 'restore';
        /** The item's shape, which sizes and places the buttons. */
        shape: 'card' | 'row' | 'line';
        /**
         * Called once the item has slid away, with the direction's meaning, `read` or `skipped`, which swipe.ts
         * decides. It answers whether it did what was asked; an item it did not springs back.
         */
        onswipe: (state: ItemState) => Promise<boolean>;
    }

    let { link, does, shape, onswipe }: Props = $props();
    /** Where the item is while it is swiped; null at rest. */
    let slide = $state<Slide | null>(null);
    let iconSize = $derived(shape === 'line' ? 18 : 24);

    /**
     * How many times sooner than far enough the colour is full, so that the item under it is soon out of the way of
     * the words.
     */
    const SOON = 3.5;

    /** How much of the colour shows over the item. */
    let colour = $derived(slide === null ? 0 : Math.min(1, slide.strength * SOON));

    const reading = hasReading() ? getReading() : null;
    /** Whether the user is still told what each way of closing means, which a page outside the reading view never does. */
    let teaches = $derived(reading?.teaches ?? false);
    /** The buttons that say what they mean, in the order they stand. */
    let captions = $derived<readonly ItemState[]>(does === 'clear' ? ['skipped', 'read'] : ['read']);

    const gesture = swipe({
        link: () => link,
        onlyRead: () => does === 'read',
        onslide: (next) => {
            slide = next;
        },
        onswipe: async (state) => onswipe(state),
    });

    function attach(overlay: HTMLElement): (() => void) | undefined {
        const host = overlay.parentElement;
        if (host === null) {
            return undefined;
        }
        host.toggleAttribute('data-swipeable', true);
        return gesture.attach(host);
    }
</script>

<!-- Once the item is being swiped the buttons are in the way of what the swipe shows. -->
{#if slide === null}
    <div class={['actions', shape]}>
        <!-- Each on the side its swipe goes. -->
        {#if does === 'clear'}
            <button
                class="skipped"
                aria-label={CLOSING.skipped.label}
                onclick={() => {
                    gesture.commit('skipped');
                }}
                title={teaches ? undefined : CLOSING.skipped.label}
                type="button"
            >
                <Icon name={CLOSING.skipped.icon} size={iconSize} />
            </button>
        {/if}
        {#if does === 'restore'}
            <button
                class="read"
                aria-label="Restore"
                onclick={() => {
                    gesture.commit('read');
                }}
                title="Restore"
                type="button"
            >
                ↩
            </button>
        {:else}
            <button
                class="read"
                aria-label={CLOSING.read.label}
                onclick={() => {
                    gesture.commit('read');
                }}
                title={teaches ? undefined : CLOSING.read.label}
                type="button"
            >
                <Icon name={CLOSING.read.icon} size={iconSize} />
            </button>
        {/if}
        <!-- What each button means, shown to the left of both while the mouse rests on it, so that neither moves. Past that, each
             has the browser's tooltip. -->
        {#if teaches && does !== 'restore'}
            {#each captions as state (state)}
                <span class={['means', `of-${state}`]} aria-hidden="true">
                    <strong>{CLOSING[state].label}</strong>
                    {CLOSING[state].means}
                </span>
            {/each}
        {/if}
    </div>
{/if}
<!-- Restoring an item is the same either way, so it keeps the one colour. -->
<!-- The colour covers the item early in a swipe. What marks where letting go would close it is the words, which grow. -->
<div
    style:opacity={colour}
    class="overlay"
    class:past={slide?.past === true}
    class:no={does === 'clear' && slide?.state === 'skipped'}
    aria-hidden="true"
    {@attach attach}
>
    {#if slide !== null}
        <div class="says">
            <!-- A swipe either way means the same when it restores an item. -->
            {#if does === 'restore'}
                ↩ Restore
            {:else}
                <span><Icon name={CLOSING[slide.state].icon} size={28} />{CLOSING[slide.state].label}</span>
                {#if teaches}<small>{CLOSING[slide.state].means}</small>{/if}
            {/if}
        </div>
    {/if}
</div>

<style>
    :global([data-swipeable]) {
        position: relative;
        cursor: pointer;
        user-select: none;

        /* Vertical scrolling stays the browser's; a sideways drag is the swipe. */
        touch-action: pan-y;
    }

    /* What a swipe shows over the item: the colour and words of what letting go would mean. */
    .overlay {
        position: absolute;
        inset: 0;
        display: grid;
        place-items: center;
        padding: 0 16px;
        border-radius: inherit;
        background: var(--ok);
        color: #ffffff;
        font-weight: 600;
        font-size: var(--fs-display);
        line-height: 1;
        pointer-events: none;
        container-type: size;
    }

    .overlay.no {
        background: var(--no);
    }

    /* The icon and the label, with what they mean beside them. They grow, a little too far and back, at the step. */
    .says {
        display: flex;
        gap: 12px;
        align-items: center;
        scale: 0.8;
    }

    .past .says {
        scale: 1;
    }

    @media (prefers-reduced-motion: no-preference) {
        .overlay {
            transition: opacity 0.09s;
        }

        .says {
            transition: scale 0.18s cubic-bezier(0.3, 1.8, 0.5, 1);
        }
    }

    /* They never wrap: what they mean takes the room that is left. */
    .says span {
        display: flex;
        flex: none;
        gap: 10px;
        align-items: center;
        white-space: nowrap;
    }

    small {
        font-weight: 400;
        font-size: var(--fs-meta);
        line-height: 1.3;
        text-wrap: balance;
    }

    /* An item of one line has no room for what they mean. */
    @container (max-height: 50px) {
        small {
            display: none;
        }
    }

    /* An item tall enough has what they mean under them. */
    @container (min-height: 80px) {
        .says {
            flex-direction: column;
            gap: 8px;
        }

        small {
            max-width: 260px;
            text-align: center;
        }
    }

    /* The buttons float at the right edge without taking layout space. Their backdrop lets clicks through, so a link
       beneath it still works. */
    .actions {
        position: absolute;
        inset: 0 0 0 auto;
        display: none;
        gap: 10px;
        align-items: center;
        padding: 0 14px 0 56px;
        border-radius: inherit;
        background: linear-gradient(to right, transparent, var(--bg) 44px);
        pointer-events: none;
    }

    .actions.card {
        top: auto;
        padding: 12px 14px 12px 56px;
        background: linear-gradient(to right, transparent, var(--card) 44px);
    }

    @media (hover: hover) {
        :global([data-swipeable]:hover) > .actions {
            display: flex;
        }
    }

    button {
        display: grid;
        place-items: center;
        width: 52px;
        height: 52px;
        border: 1.5px solid var(--tint);
        border-radius: 50%;
        background: var(--card);
        color: var(--tint);
        font-size: 24px;
        line-height: 1;
        cursor: pointer;
        pointer-events: auto;
    }

    .line button {
        width: 40px;
        height: 40px;
        font-size: 18px;
    }

    @media (hover: hover) {
        button:hover {
            background: var(--tint);
            color: #ffffff;
        }
    }

    /* Out of the flow, so that the buttons stay where they are, and ending where the first of them starts. */
    .means {
        position: absolute;
        right: 100%;
        width: max-content;
        max-width: 250px;
        margin-right: -46px;
        padding: 6px 12px;
        border: 1.5px solid var(--tint);
        border-radius: var(--radius-m);
        background: var(--card);
        color: var(--mut);
        font-size: var(--fs-meta);
        opacity: 0;
    }

    .means strong {
        color: var(--tint);
    }

    /* A card is too narrow for it beside the buttons: it sits over them. */
    .card .means {
        right: 14px;
        bottom: 100%;
        margin-right: 0;
        margin-bottom: -4px;
    }

    /* Only once the mouse has rested there, so that someone who knows the button never sees it. */
    @media (hover: hover) {
        .actions:has(.skipped:hover) .of-skipped,
        .actions:has(.read:hover) .of-read {
            opacity: 1;
            transition: opacity 0.15s 0.35s;
        }
    }

    .read,
    .of-read {
        --tint: var(--ok);
    }

    .of-skipped {
        --tint: var(--no);
    }

    .skipped {
        --tint: var(--no);
    }
</style>
