<!--
  @component

  A box to type a search in, which narrows what is under it as the user types
-->
<script lang="ts">
    interface Props {
        /** What is searched, which the empty box says too. */
        label: string;
        value: string;
    }

    let { label, value = $bindable() }: Props = $props();
</script>

<input
    aria-label={label}
    autocapitalize="off"
    autocomplete="off"
    enterkeyhint="search"
    placeholder={label}
    type="search"
    bind:value
/>

<style>
    /* 16px or more, or the iPhone zooms the page in when the box is tapped. */
    input {
        width: 100%;
        padding: 10px 14px;
        border: 1px solid var(--line);
        border-radius: var(--radius-m);
        background: var(--card);
        color: var(--fg);
        font: inherit;
        font-size: var(--fs-body);
    }

    input:focus {
        border-color: var(--acc);
        outline: none;
    }
</style>
