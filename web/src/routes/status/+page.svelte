<!--
  @component

  The status page: the pipeline's latest runs, newest first, each a mark, when it started and a line saying how it
  went, which opens to show what went wrong. A button starts a run now. Under them, the apps the reader has connected
-->
<script lang="ts">
    import { refreshAll } from '$app/navigation';
    import { errorText } from '#lib/http.ts';
    import Connections from '#lib/Connections.svelte';
    import Icon from '#lib/Icon.svelte';
    import Logo from '#lib/Logo.svelte';
    import { count, markOf, went } from '#lib/runs.ts';
    import { dayAndTime, displayDate } from '#lib/dates.ts';
    import { startRun } from '#lib/reading-view/api.ts';
    import type { PageProps } from './$types';

    /** How often the list is read again while a run is going. */
    const REREAD_MS = 3000;
    /** Said after a run's time when the schedule did not start it. */
    const STARTED_BY = { schedule: null, reader: 'started from the web', hand: 'started by command' } as const;

    let { data }: PageProps = $props();
    let isStarting = $state(false);
    let refusal = $state<string | null>(null);
    let isRunning = $derived(data.runs.some((run) => run.state === 'running'));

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

<main>
    <header>
        <Logo href="/" label="Back to the news" title="Back to the news" />
        <button disabled={isStarting || isRunning} onclick={() => void runNow()} type="button">Run now</button>
    </header>

    {#if refusal !== null}
        <p class="bad">{refusal}</p>
    {/if}
    {#if data.missed !== null}
        <p class="bad">No run started at the scheduled time, {dayAndTime(new Date(data.missed))}.</p>
    {/if}
    {#if data.runs.length === 0}
        <p class="meta">There has been no run yet.</p>
    {/if}

    <ol>
        {#each data.runs as run (run.id)}
            {@const mark = markOf(run)}
            <li>
                <span class={['mark', mark]}><Icon name={mark} /></span>
                <div>
                    <div>
                        {dayAndTime(new Date(run.startedAt))}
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

    <Connections />
</main>

<style>
    main {
        max-width: 720px;
        margin: 0 auto;
        padding: 32px 24px 80px;
    }

    header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 28px;
        padding: 3px 2px;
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
