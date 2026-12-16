<!--
  @component

  The preferences page: what the user has said that their news is chosen by, which is the text about them, what they
  like and what they dislike, each changed where it stands. A change is saved as it is made and bears on what is scored
  after it
-->
<script lang="ts">
    import { untrack } from 'svelte';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import AboutMe from '#lib/prefs/AboutMe.svelte';
    import ChangedBar from '#lib/prefs/ChangedBar.svelte';
    import EntryList from '#lib/prefs/EntryList.svelte';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
    /** A list with nothing in it starts unfolded, since there is something to do there. It is not folded as that is done. */
    const isEmpty = untrack(() => ({ likes: data.likes.length === 0, dislikes: data.dislikes.length === 0 }));
</script>

<svelte:head><title>Preferences</title></svelte:head>

<MaintenancePage current="/prefs">
    {#snippet intro()}Your news is chosen by the information below.{/snippet}

    <MaintenanceSection label="About Me" open>
        <AboutMe about={data.about} />
    </MaintenanceSection>

    <MaintenanceSection icon="like" label="Likes" open={isEmpty.likes}>
        <EntryList entries={data.likes} what="like" />
    </MaintenanceSection>

    <MaintenanceSection icon="dislike" label="Dislikes" open={isEmpty.dislikes}>
        <EntryList entries={data.dislikes} what="dislike" />
    </MaintenanceSection>

    <ChangedBar />
</MaintenancePage>
