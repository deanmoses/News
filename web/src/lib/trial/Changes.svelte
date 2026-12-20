<!--
  @component

  What a trial would change of the reading view, as lists of stories a user can judge it by: what a dislike would newly
  leave out, what one no longer would, and what would move most, up and down. A list with nothing
  in it is not there, and each folds. Nothing can be closed here, and no score is shown, as nowhere else
-->
<script lang="ts">
    import type { Compared, Comparison } from '@news/shared';
    import type { Snippet } from 'svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import Line from '#lib/reading-view/Line.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';

    interface Props {
        comparison: Comparison;
    }

    let { comparison }: Props = $props();
    let { nowLeftOut, noLongerLeftOut, movedUp, movedDown } = $derived(comparison);
    let isSame = $derived(
        [nowLeftOut, noLongerLeftOut, movedUp, movedDown].every((list: readonly unknown[]) => list.length === 0),
    );

    /** Said of both lists of what moved. Moses's words. */
    const CHANCE =
        "Some of this movement is random: stories shift a bit when they're re-scored, even when your preferences don't change.";
</script>

{#snippet story(item: Compared, more?: Snippet)}
    <Line
        id={item.id}
        kind={item.tab}
        link={item.link}
        publishedOn={item.publishedOn}
        readBy={[]}
        source={item.source}
        title={item.title}
    >
        {#if item.trial.reason !== '' && item.trial.reason !== item.trial.category}
            <Meta block>{item.trial.reason}</Meta>
        {/if}
        {@render more?.()}
    </Line>
{/snippet}

{#if isSame}
    <Note>This trial would change nothing much.</Note>
{/if}

{#if nowLeftOut.length > 0}
    <MaintenanceSection open label="Now Left Out">
        <Note>Stories that used to be in your news but are now in Left Out.</Note>
        <ul>
            {#each nowLeftOut as item (item.id)}
                {#snippet why()}<Meta block>Left out as: {item.trial.category}</Meta>{/snippet}
                {@render story(item, why)}
            {/each}
        </ul>
    </MaintenanceSection>
{/if}

{#if noLongerLeftOut.length > 0}
    <MaintenanceSection open label="No Longer Left Out">
        <Note>Stories that used to be in Left Out but are now in your news.</Note>
        <ul>
            {#each noLongerLeftOut as item (item.id)}
                {#snippet was()}<Meta block>Had been left out as: {item.now.category}</Meta>{/snippet}
                {@render story(item, was)}
            {/each}
        </ul>
    </MaintenanceSection>
{/if}

{#if movedUp.length > 0}
    <MaintenanceSection open label="Most Moved Up">
        <Note>The stories that most moved up in the rankings. {CHANCE}</Note>
        <ul>
            {#each movedUp as item (item.id)}
                {@render story(item)}
            {/each}
        </ul>
    </MaintenanceSection>
{/if}

{#if movedDown.length > 0}
    <MaintenanceSection open label="Most Moved Down">
        <Note>The stories that most moved down in the rankings. {CHANCE}</Note>
        <ul>
            {#each movedDown as item (item.id)}{@render story(item)}{/each}
        </ul>
    </MaintenanceSection>
{/if}

<style>
    ul {
        margin: 4px 0 8px;
    }
</style>
