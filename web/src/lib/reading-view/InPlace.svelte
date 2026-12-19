<!--
  @component

  Says where the items inside it are, for what is recorded of an open or a close (opening.ts). It draws nothing and takes no room:
  its children lie as if it were not there. Items outside any are in a tab.
-->
<script lang="ts">
    import type { Place } from '@news/shared';
    import type { Snippet } from 'svelte';
    import { PLACED } from './opening.ts';

    interface Props {
        place: Place;
        children: Snippet;
    }

    let { place, children }: Props = $props();
</script>

<div {...{ [PLACED]: place }}>{@render children()}</div>

<style>
    div {
        display: contents;
    }
</style>
