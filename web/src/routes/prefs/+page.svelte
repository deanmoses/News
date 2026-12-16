<!--
  @component

  The preferences page: what the user has said that their news is chosen by, which is the text about them, what they
  like and what they dislike, each changed where it stands. A change is saved as it is made and bears on what is scored
  after it
-->
<script lang="ts">
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import AboutMe from '#lib/prefs/AboutMe.svelte';
    import ChangedBar from '#lib/prefs/ChangedBar.svelte';
    import EntryList from '#lib/prefs/EntryList.svelte';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
</script>

<svelte:head><title>Preferences</title></svelte:head>

<MaintenancePage current="/prefs">
    {#snippet intro()}Your news is chosen by the information below.{/snippet}

    <AboutMe about={data.about} />
    <EntryList entries={data.likes} what="like" />
    <EntryList entries={data.dislikes} what="dislike" />
    <ChangedBar />
</MaintenancePage>
