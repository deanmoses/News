<!--
  @component

  Where a user adds sources: by URL, or from those that others here follow
-->
<script lang="ts">
    import SourcesPage from '#lib/SourcesPage.svelte';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
</script>

<SourcesPage following={false} sources={data.sources} />
