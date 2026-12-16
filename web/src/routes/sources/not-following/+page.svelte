<!--
  @component

  The sources the user does not follow
-->
<script lang="ts">
    import SourcesPage from '#lib/SourcesPage.svelte';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
</script>

<SourcesPage following={false} sources={data.sources} />
