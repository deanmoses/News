<!--
  @component

  A page inside its layout, as SvelteKit draws them, for drawReading() in reading-view.ts
-->
<script lang="ts">
    import type { Component, Snippet } from 'svelte';

    interface Props {
        layout: Component<{ data: unknown; params: object; children: Snippet }>;
        page: Component<{ data: unknown; params: object }>;
        data: unknown;
        /** What the address gives the page, which a test changes by `go`. */
        params: object;
    }

    let given: Props = $props();
    let gone = $state.raw<object | null>(null);
    let params = $derived(gone ?? given.params);

    /** Goes to another address of the same page, which SvelteKit draws in place with what that address gives it. */
    export function go(next: object): void {
        gone = next;
    }
</script>

<given.layout data={given.data} {params}><given.page data={given.data} {params} /></given.layout>
