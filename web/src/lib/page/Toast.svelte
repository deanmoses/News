<!--
  @component

  The note that shows for a few seconds after an item is removed, with a way to undo it
-->
<script lang="ts">
    interface Props {
        message: string;
        /** Puts back what was just removed. Absent when there is nothing to undo. */
        onundo?: (() => void) | undefined;
    }

    let { message, onundo }: Props = $props();
</script>

<div role="status">
    {message}
    {#if onundo !== undefined}
        <button onclick={onundo} type="button">Undo</button>
    {/if}
</div>

<style>
    div {
        position: fixed;
        bottom: 28px;
        left: 50%;
        padding: 9px 16px;
        border-radius: 999px;
        background: var(--fg);
        box-shadow: 0 4px 16px rgb(0 0 0 / 30%);
        color: var(--bg);
        font-size: 14px;
        transform: translateX(-50%);
    }

    button {
        margin-left: 8px;
        border: 0;
        background: none;
        color: inherit;
        font: inherit;
        font-weight: 600;
        text-decoration: underline;
        cursor: pointer;
    }
</style>
