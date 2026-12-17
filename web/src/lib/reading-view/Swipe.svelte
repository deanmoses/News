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
                title={CLOSING.skipped.label}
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
                title={CLOSING.read.label}
                type="button"
            >
                <Icon name={CLOSING.read.icon} size={iconSize} />
            </button>
        {/if}
    </div>
{/if}
<!-- Restoring an item is the same either way, so it keeps the one colour. -->
<div
    style:opacity={slide?.strength ?? 0}
    class="overlay"
    class:no={does === 'clear' && slide?.state === 'skipped'}
    aria-hidden="true"
    {@attach attach}
>
    {#if slide !== null}
        <!-- A swipe either way means the same when it restores an item. -->
        {#if does === 'restore'}
            ↩ Restore
        {:else}
            <Icon name={CLOSING[slide.state].icon} size={28} />{CLOSING[slide.state].label}
        {/if}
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
        display: flex;
        gap: 10px;
        align-items: center;
        justify-content: center;
        border-radius: inherit;
        background: var(--ok);
        color: #ffffff;
        font-weight: 600;
        font-size: var(--fs-display);
        line-height: 1;
        pointer-events: none;
    }

    .overlay.no {
        background: var(--no);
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

    .read {
        --tint: var(--ok);
    }

    .skipped {
        --tint: var(--no);
    }
</style>
