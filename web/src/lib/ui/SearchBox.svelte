<!--
  @component

  A box to type a search in, which narrows what is under it as the user types, or to paste a URL in. Only a
  search has the magnifying glass, which tells the two apart
-->
<script lang="ts">
    import Icon from '#lib/ui/Icon.svelte';

    interface Props {
        /** What is searched, which the empty box says too. */
        label: string;
        value: string;
        /** Whether it is for a URL, which a phone has a keyboard of its own for. */
        isUrl?: boolean;
    }

    let { label, value = $bindable(), isUrl = false }: Props = $props();
</script>

<div class="box">
    {#if !isUrl}<span><Icon name="search" size={17} /></span>{/if}
    <input
        class:searches={!isUrl}
        aria-label={label}
        autocapitalize="off"
        autocomplete="off"
        enterkeyhint="search"
        inputmode={isUrl ? 'url' : 'search'}
        placeholder={label}
        spellcheck={!isUrl}
        type={isUrl ? 'text' : 'search'}
        bind:value
    />
</div>

<style>
    .box {
        position: relative;
        width: 100%;
    }

    /* Over the box's left end; a tap on it goes through to the box. */
    span {
        display: flex;
        position: absolute;
        inset: 0 auto 0 14px;
        align-items: center;
        color: var(--mut);
        pointer-events: none;
    }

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

    .searches {
        padding-left: 40px;
    }

    input:focus {
        border-color: var(--acc);
        outline: none;
    }
</style>
