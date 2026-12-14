<!--
  @component

  The status page: the pipeline's latest runs, newest first, each with what it did and what went wrong, and a button
  that starts one now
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
    const STARTED_BY = { schedule: 'on schedule', reader: 'from this page', hand: 'by command' } as const;
    const STATE = { good: 'Good', failed: 'Failed', running: 'Running' } as const;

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

    /** What a run did, in a line, as far as it got. */
    function did(run: Run): string {
        const parts = [
            run.feeds === null ? null : `${String(run.feeds)} feeds`,
            run.newItems === null ? null : `${String(run.newItems)} new`,
            run.scored === null ? null : `${String(run.scored)} scored`,
            run.unscored === null || run.unscored === 0 ? null : `${String(run.unscored)} not scored`,
        ];
        return parts.filter((part) => part !== null).join(' · ');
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
            <li>
                <div class="when">
                    <span class={run.state}>{STATE[run.state]}</span>
                    {dayAndTime(new Date(run.startedAt))}
                    <span class="meta">{STARTED_BY[run.startedBy]}</span>
                </div>
                {#if did(run) !== ''}
                    <div class="meta">{did(run)}</div>
                {/if}
                {#if run.error !== null}
                    <div class="bad">{run.error}</div>
                {/if}
                {#if run.failedFeeds.length > 0 || run.stopped.length > 0}
                    <ul>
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
                    </ul>
                {/if}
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
        padding: 14px 0;
        border-top: 1px solid var(--line);
    }

    ul {
        margin-top: 6px;
    }

    ul li {
        margin: 4px 0;
        font-size: 14px;
        overflow-wrap: anywhere;
    }

    .when span:first-child {
        display: inline-block;
        min-width: 64px;
        font-weight: 600;
    }

    .good {
        color: var(--ok);
    }

    .failed,
    .bad {
        color: var(--no);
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
