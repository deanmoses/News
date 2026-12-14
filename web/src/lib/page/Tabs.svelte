<!--
  @component

  The page's header: today's date at left, and at right the three tabs, each an icon with a tooltip
-->
<script lang="ts">
    import type { SourceKind } from '@news/shared';

    interface Props {
        /** The tab showing. */
        tab: SourceKind;
    }

    const TABS = [
        { tab: 'read', label: 'Articles' },
        { tab: 'watch', label: 'Videos' },
        { tab: 'listen', label: 'Podcasts' },
    ] as const;
    const TODAY = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

    let { tab = $bindable() }: Props = $props();

    function chooser(choice: SourceKind): () => void {
        return () => {
            tab = choice;
        };
    }
</script>

<header>
    <div>{TODAY}</div>
    <div class="tabs" role="tablist">
        {#each TABS as choice (choice.tab)}
            <button
                aria-label={choice.label}
                aria-selected={tab === choice.tab}
                onclick={chooser(choice.tab)}
                role="tab"
                title={choice.label}
                type="button"
            >
                <svg viewBox="0 0 24 24">
                    {#if choice.tab === 'read'}
                        <path d="M5 6h14M5 10h14M5 14h14M5 18h9" />
                    {:else if choice.tab === 'watch'}
                        <rect height="13" rx="4" width="19" x="2.5" y="5.5" />
                        <path class="fill" d="M10 9.2v5.6l5-2.8z" />
                    {:else}
                        <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
                        <rect height="6.5" rx="1.8" width="4.5" x="3" y="14" />
                        <rect height="6.5" rx="1.8" width="4.5" x="16.5" y="14" />
                    {/if}
                </svg>
            </button>
        {/each}
    </div>
</header>

<style>
    header {
        display: flex;
        gap: 12px;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 28px;
        padding: 7px 2px;
        color: var(--mut);
        font:
            12px / 1 ui-serif,
            Georgia,
            serif;
        letter-spacing: 0.14em;
        text-transform: uppercase;
    }

    .tabs {
        display: flex;
        gap: 4px;
        padding: 3px;
        border-radius: 9px;
        background: var(--tile);
    }

    button {
        display: flex;
        padding: 5px 14px;
        border: 0;
        border-radius: 7px;
        background: none;
        color: var(--mut);
        cursor: pointer;
    }

    [aria-selected='true'] {
        background: var(--card);
        box-shadow: 0 1px 2px rgb(0 0 0 / 15%);
        color: var(--fg);
    }

    svg {
        display: block;
        width: 20px;
        height: 20px;
        fill: none;
        stroke: currentcolor;
        stroke-linecap: round;
        stroke-linejoin: round;
        stroke-width: 1.7;
    }

    svg .fill {
        fill: currentcolor;
        stroke-width: 1;
    }
</style>
