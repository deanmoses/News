<!--
  @component

  The status page: the pipeline's latest runs, newest first, each a mark, when it started and a line saying how it
  went, which opens to show what went wrong. Above them, what a run does, when the next is due, and a button that starts
  one now. The reader is told of a run as a check for new articles
-->
<script lang="ts">
    import { markOf, momentOf } from '@news/shared';
    import { refreshAll } from '$app/navigation';
    import { errorText } from '#lib/http.ts';
    import Icon from '#lib/Icon.svelte';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import { count, went } from '#lib/runs.ts';
    import { dayAndTime, displayDate, localDay, timeOfDay } from '#lib/dates.ts';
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
    /** When the daily run is, as the reader's clock has it. The next is never more than a day away. */
    let schedule = $derived.by(() => {
        if (data.next === null) {
            return 'every day.';
        }
        const isToday = localDay(data.next) === localDay(momentOf(new Date()));
        return `every day at ${timeOfDay(data.next)}. Next: ${isToday ? 'today' : 'tomorrow'}.`;
    });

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
    <div class="start">
        <p class="meta">Collects and ranks new articles {schedule}</p>
        <button disabled={isChecking} onclick={() => void runNow()} type="button">
            {isChecking ? 'Checking…' : 'Check for new articles'}
        </button>
    </div>

    {#if refusal !== null}
        <p class="bad">{refusal}</p>
    {/if}
    {#if data.missed !== null}
        <p class="bad">The check due {dayAndTime(data.missed)} did not start.</p>
    {/if}

    <h2>Recent checks</h2>
    {#if data.runs.length === 0}
        <p class="meta">There have been no checks yet.</p>
    {/if}

    <ol>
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
</MaintenancePage>

<style>
    .start {
        display: flex;
        flex-wrap: wrap;
        gap: 12px 24px;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 28px;
    }

    .start p {
        flex: 1 1 260px;
        margin: 0;
    }

    h2 {
        margin: 0 0 10px;
        font-size: var(--fs-body);
    }

    button {
        padding: 8px 14px;
        border: 1px solid var(--line);
        border-radius: var(--radius-s);
        background: var(--card);
        color: var(--fg);
        font: inherit;
        font-size: var(--fs-text);
        cursor: pointer;
    }

    button:disabled {
        color: var(--mut);
        cursor: default;
    }

    ol > li {
        display: flex;
        gap: 10px;
        padding: 14px 0;
        border-top: 1px solid var(--line);
    }

    .good {
        color: var(--ok);
    }

    .warning {
        color: var(--warn);
    }

    .failed,
    .bad {
        color: var(--no);
    }

    .mark {
        flex: none;
        margin-top: 2px;
    }

    .running {
        color: var(--mut);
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

    .bad {
        font-size: var(--fs-text);
        overflow-wrap: anywhere;
    }

    .meta {
        color: var(--mut);
        font-size: var(--fs-meta);
    }
</style>
