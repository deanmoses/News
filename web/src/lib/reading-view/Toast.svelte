<!--
  @component

  The note that shows for a few seconds after an item is removed, with a way to undo it
-->
<script lang="ts">
    interface Props {
        message: string;
        /** Puts back what was just removed. Absent when there is nothing to undo. */
        onundo?: (() => void) | undefined;
        /** Whether the tabs are a bar along the foot of the window, which it must not cover. */
        isAboveBar?: boolean;
    }

    let { message, onundo, isAboveBar = false }: Props = $props();
</script>

<div class={{ above: isAboveBar }} role="status">
    {message}
    {#if onundo !== undefined}
        <button onclick={onundo} type="button">Undo</button>
    {/if}
</div>

<style>
    /* Large enough to read and hit at arm's length on an iPad: it is on screen for only a few seconds. */
    div {
        position: fixed;
        bottom: 32px;
        left: 50%;
        display: flex;
        gap: 20px;
        align-items: center;
        max-width: calc(100vw - 32px);
        padding: 12px 12px 12px 28px;
        border-radius: 999px;
        background: var(--fg);
        box-shadow: 0 6px 24px rgb(0 0 0 / 35%);
        color: var(--bg);
        font-size: var(--fs-title);
        transform: translateX(-50%);
    }

    .above {
        bottom: calc(70px + env(safe-area-inset-bottom));
    }

    /* With no button at its right end, the message sits in the middle. */
    div:not(:has(button)) {
        padding-right: 28px;
    }

    /* Undo is the reason the toast exists, so it is a button in its own right, not a link in a sentence. */
    button {
        min-width: 120px;
        padding: 12px 28px;
        border: 0;
        border-radius: 999px;
        background: var(--bg);
        color: var(--fg);
        font: inherit;
        font-size: var(--fs-display);
        font-weight: 700;
        cursor: pointer;
    }

    @media (hover: hover) {
        button:hover {
            background: color-mix(in srgb, var(--bg), var(--fg) 12%);
        }
    }
</style>
