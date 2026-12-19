<!--
  @component

  The mark of a video or a podcast, before the name of its source, wherever stories of every kind are together: the
  rows of a search, and the other versions of a cluster (Also.svelte). An article has none, since most stories are one.
  Neither has a story's own row in a tab, which says the kind itself, nor in What We're Reading, where the source's own
  icon is often YouTube's and says it already.
-->
<script lang="ts">
    import type { SourceKind } from '@news/shared';
    import { KINDS } from '#lib/kinds.ts';
    import Icon from '#lib/ui/Icon.svelte';

    interface Props {
        kind: SourceKind;
    }

    let { kind }: Props = $props();
    let one = $derived(KINDS.find((known) => known.kind === kind)?.one ?? null);
</script>

{#if one !== null}
    <span aria-label={one} role="img" title={one}><Icon name={kind} inline size={14} /></span>
{/if}

<style>
    span {
        margin-right: 5px;
    }
</style>
