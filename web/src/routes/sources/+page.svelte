<!--
  @component

  The sources the user follows
-->
<script lang="ts">
    import SourcesPage from '#lib/SourcesPage.svelte';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
</script>

<SourcesPage following={true} sources={data.sources} />
