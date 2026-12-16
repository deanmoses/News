<!--
  @component

  Something to type into in a form, under its name: one line, or a box of several that grows with what is in it. It is
  for the user's own words, so browsers and password managers are told not to fill it in
-->
<script lang="ts">
    interface Props {
        label: string;
        value: string;
        /** How many lines the box has at first; one is a line that does not grow. */
        lines?: number;
        required?: boolean;
        /** Shown while it is empty. */
        placeholder?: string | undefined;
        /** Whether the user starts typing in it as it appears. */
        focused?: boolean;
    }

    let { label, value = $bindable(), lines = 1, required = false, placeholder, focused = false }: Props = $props();

    /** What 1Password, LastPass, Bitwarden, Dashlane and Proton Pass each look for, to leave a field alone. */
    const UNFILLED = {
        autocomplete: 'off',
        'data-1p-ignore': 'true',
        'data-lpignore': 'true',
        'data-bwignore': 'true',
        'data-form-type': 'other',
        'data-protonpass-ignore': 'true',
    } as const;

    function start(node: HTMLElement): void {
        if (focused) {
            node.focus();
        }
    }
</script>

<label>
    <span>{label}</span>
    {#if lines === 1}
        <input {...UNFILLED} {placeholder} {required} type="text" bind:value {@attach start} />
    {:else}
        <textarea
            {...UNFILLED}
            style:min-height="calc({lines}lh + 22px)"
            {placeholder}
            {required}
            rows={lines}
            bind:value
            {@attach start}></textarea>
    {/if}
</label>

<style>
    label {
        display: block;
    }

    span {
        display: block;
        margin-bottom: 4px;
        color: var(--mut);
        font-size: var(--fs-meta);
    }

    /* 16px or more, or the iPhone zooms the page in when the box is tapped. */
    input,
    textarea {
        display: block;
        width: 100%;
        padding: 10px 14px;
        border: 1px solid var(--line);
        border-radius: var(--radius-m);
        background: var(--card);
        color: var(--fg);
        font: inherit;
        font-size: var(--fs-body);
    }

    textarea {
        field-sizing: content;
        resize: vertical;
    }

    input:focus,
    textarea:focus {
        border-color: var(--acc);
        outline: none;
    }
</style>
