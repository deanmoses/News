<!--
  @component

  The status page: the pipeline's latest runs, newest first, each a mark, when it started and a line saying how it
  went, which opens to show what went wrong. A button starts a run now
-->
<script lang="ts">
    import type { Run } from '@news/shared';
    import { refreshAll } from '$app/navigation';
    import { errorText } from '#lib/auth/api.ts';
    import { dayAndTime, displayDate } from '#lib/dates.ts';
    import { startRun } from '#lib/page/api.ts';
    import type { PageProps } from './$types';

    /** How often the list is read again while a run is going. */
    const REREAD_MS = 3000;
    const THIS_YEAR = new Date().getFullYear();
    /** Said after a run's time when the schedule did not start it. */
    const STARTED_BY = { schedule: null, reader: 'started from the web', hand: 'started by command' } as const;

    /** How a row is marked: a run that did not finish is worse than one that finished with something missing. */
    type Mark = 'good' | 'warning' | 'failed' | 'running';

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

    function markOf(run: Run): Mark {
        if (run.state !== 'failed') {
            return run.state;
        }
        return run.error === null ? 'warning' : 'failed';
    }

    function count(number: number, one: string, many: string): string {
        return `${String(number)} ${number === 1 ? one : many}`;
    }

    /** How a run went, in a line. */
    function went(run: Run): string {
        if (run.state === 'running') {
            return 'Running…';
        }
        if (run.state === 'good') {
            return `All feeds retrieved, ${count(run.newItems ?? 0, 'new item', 'new items')}`;
        }
        const failed = run.failedFeeds.length;
        const parts = [
            run.error === null ? null : 'The run did not finish',
            failed === 0
                ? null
                : `${String(failed)}${run.feeds === null ? '' : ` of ${String(run.feeds)}`} ${failed === 1 ? 'feed' : 'feeds'} failed`,
            run.unscored !== null && run.unscored > 0 ? `${count(run.unscored, 'item', 'items')} not scored` : null,
        ].filter((part) => part !== null);
        return parts.length > 0 ? parts.join(', ') : 'Scoring had trouble';
    }
</script>

<svelte:head><title>Runs</title></svelte:head>

<main>
    <header>
        <a href="/">← Back</a>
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
                <svg class={mark} aria-hidden="true" viewBox="0 0 24 24">
                    {#if mark === 'good'}
                        <circle cx="12" cy="12" r="9.5" />
                        <path d="m7.5 12.5 3 3 6-6.5" />
                    {:else if mark === 'running'}
                        <circle cx="12" cy="12" r="9.5" />
                        <path d="M12 7v5l3 2" />
                    {:else if mark === 'failed'}
                        <circle cx="12" cy="12" r="9.5" />
                        <path d="m8.5 8.5 7 7m0-7-7 7" />
                    {:else}
                        <path d="M12 3.5 2.5 20h19z" />
                        <path d="M12 10v4.5M12 17.4v.1" />
                    {/if}
                </svg>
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
                                                : `last answered ${displayDate(feed.lastCollected, THIS_YEAR)}`}
                                        </span>
                                    </li>
                                {/each}
                                {#each run.stopped as reason, index (index)}
                                    <li>Scoring: {reason}</li>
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
        color: var(--mut);
        font: 12px / 1 var(--serif);
        letter-spacing: 0.14em;
        text-transform: uppercase;
    }

    button {
        padding: 8px 14px;
        border: 1px solid var(--line);
        border-radius: 7px;
        background: var(--card);
        color: var(--fg);
        font: inherit;
        letter-spacing: inherit;
        text-transform: inherit;
        cursor: pointer;
    }

    button:disabled {
        color: var(--mut);
        cursor: default;
    }

    ol,
    ul {
        margin: 0;
        padding: 0;
        list-style: none;
    }

    ol > li {
        display: flex;
        gap: 10px;
        padding: 14px 0;
        border-top: 1px solid var(--line);
    }

    svg {
        flex: none;
        width: 20px;
        height: 20px;
        margin-top: 2px;
        fill: none;
        stroke: currentcolor;
        stroke-linecap: round;
        stroke-linejoin: round;
        stroke-width: 1.8;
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

    .running {
        color: var(--mut);
    }

    summary {
        font-size: 14px;
        cursor: pointer;
    }

    ul {
        margin-top: 6px;
    }

    ul li {
        margin: 4px 0;
        font-size: 14px;
        overflow-wrap: anywhere;
    }

    .bad {
        font-size: 14px;
        overflow-wrap: anywhere;
    }

    .meta {
        color: var(--mut);
        font-size: 13px;
    }
</style>
