<script lang="ts">
    import '../app.css';
    import type { LayoutProps } from './$types';
    import { onMount } from 'svelte';
    import { watchOpens } from '#lib/reading-view/opening.ts';

    let { children }: LayoutProps = $props();

    onMount(watchOpens);
</script>

{@render children()}
