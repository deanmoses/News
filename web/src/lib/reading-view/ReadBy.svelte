<!--
  @component

  A badge saying who has read an item, of those the page tells of, or nothing when none has. It is a badge because it is
  about people, which sets it apart from all that is said of the item itself. It is not to be tapped
-->
<script lang="ts">
    import { readThis } from '#lib/people.ts';
    import Icon from '#lib/ui/Icon.svelte';

    interface Props {
        /** Their usernames. */
        usernames: readonly string[];
        /** Whether to name the user too, who has read it. */
        you?: boolean;
    }

    let { usernames, you = false }: Props = $props();
</script>

{#if you || usernames.length > 0}
    <span><Icon name="people" size={14} />{readThis(usernames, you)}</span>
{/if}

<style>
    span {
        display: inline-flex;
        gap: 5px;
        align-items: center;
        padding: 1px 9px 1px 7px;
        border-radius: 999px;
        background: var(--tile);
        color: var(--fg);
        font-size: var(--fs-meta);
        vertical-align: middle;
    }
</style>
