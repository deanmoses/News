<!--
  @component

  The status page: the pipeline's latest runs, newest first, each a mark, when it started and a line saying how it
  went, which opens to show what went wrong. Above them, what a run does and when, and a button that starts one
  now. The reader is told of a run as a check for new articles
-->
<script lang="ts">
    import { markOf } from '@news/shared';
    import { refreshAll } from '$app/navigation';
    import { errorText } from '#lib/http.ts';
    import Icon from '#lib/Icon.svelte';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import { count, went } from '#lib/runs.ts';
    import { dayAndTime, displayDate, timeOfDay, zoneAt } from '#lib/dates.ts';
    import { startRun } from '#lib/reading-view/api.ts';
    import type { PageProps } from './$types';

    /** How often the list is read again while a run is going. */
    const REREAD_MS = 3000;
    /** Said after a run's time when the schedule did not start it. */
    const STARTED_BY = { schedule: null, reader: 'started by you', hand: 'started by command' } as const;

    let { data }: PageProps = $props();
    let isStarting = $state(false);
    let refusal = $state<string | null>(null);
    let isRunning = $derived(data.runs.some((run) => run.state === 'running'));
    let isChecking = $derived(isStarting || isRunning);
    /**
     * When the daily run is, as the reader's clock has it. The schedule is in UTC, so by that clock it moves an hour when
     * the clocks change.
     */
    let schedule = $derived(
        data.next === null ? 'every day' : `every day at ${timeOfDay(data.next)} ${zoneAt(data.next)}`,
    );

    // A run takes about half a minute, and its row changes when it ends.
    $effect(() => {
        const timer = isRunning ? setInterval(() => void refreshAll(), REREAD_MS) : undefined;
        return () => {
            clearInterval(timer);
        };
    });

    async function runNow(): Promise<void> {
        isStarting = true;
        refusal = null;
        try {
            await startRun();
        } catch (error) {
            refusal = errorText(error);
        }
        await refreshAll();
        isStarting = false;
    }
</script>

<svelte:head><title>Status</title></svelte:head>

<MaintenancePage current="/status">
    {#snippet intro()}The system checks for new articles {schedule}.{/snippet}

    <MaintenanceSection label="Recent checks">
        {#snippet action()}
            <button disabled={isChecking} onclick={() => void runNow()} type="button">
                {isChecking ? 'Checking…' : 'Check now'}
            </button>
        {/snippet}

        {#if refusal !== null}
            <p class="bad">{refusal}</p>
        {/if}
        {#if data.missed !== null}
            <p class="bad">The check due {dayAndTime(data.missed)} did not start.</p>
        {/if}

        {#if data.runs.length === 0}
            <p>There have been no checks yet.</p>
        {/if}

        <ol class="rows">
            {#each data.runs as run (run.id)}
                {@const mark = markOf(run)}
                <li>
                    <span class={['mark', mark]}><Icon name={mark} /></span>
                    <div>
                        <div>
                            {dayAndTime(run.startedAt)}
                            {#if STARTED_BY[run.startedBy] !== null}
                                <span class="meta">• {STARTED_BY[run.startedBy]}</span>
                            {/if}
                        </div>
                        {#if mark === 'good' || mark === 'running'}
                            <div class="meta">{went(run)}</div>
                        {:else}
                            <details>
                                <summary>{went(run)}</summary>
                                <ul>
                                    {#if run.error !== null}
                                        <li>{run.error}</li>
                                    {/if}
                                    {#each run.failedFeeds as feed (feed)}
                                        <li>
                                            {feed.source}: {feed.error}
                                            <span class="meta">
                                                {feed.lastCollected === null
                                                    ? 'has never answered'
                                                    : `last answered ${displayDate(feed.lastCollected)}`}
                                            </span>
                                        </li>
                                    {/each}
                                    {#each run.stopped as reason, index (index)}
                                        <li>Scoring: {reason}</li>
                                    {/each}
                                    {#if run.groupingStopped !== null}
                                        <li>Grouping: {run.groupingStopped}</li>
                                    {/if}
                                    {#each run.appleFailed as show (show)}
                                        <li>Apple Podcasts, {show.source}: {show.error}</li>
                                    {/each}
                                    {#if run.newItems !== null}
                                        <li class="meta">
                                            {count(run.newItems, 'new item', 'new items')}{run.scored === null
                                                ? ''
                                                : `, ${String(run.scored)} scored`}
                                        </li>
                                    {/if}
                                </ul>
                            </details>
                        {/if}
                    </div>
                </li>
            {/each}
        </ol>
    </MaintenanceSection>
</MaintenancePage>

<style>
    ol > li {
        display: flex;
        gap: 10px;
    }

    .good {
        color: var(--ok);
    }

    .warning {
        color: var(--warn);
    }

    .failed {
        color: var(--no);
    }

    .running {
        color: var(--mut);
    }

    .mark {
        flex: none;
        margin-top: 2px;
    }

    summary {
        font-size: var(--fs-text);
    }

    ul {
        margin-top: 6px;
    }

    ul li {
        margin: 4px 0;
        font-size: var(--fs-text);
        overflow-wrap: anywhere;
    }
</style>
