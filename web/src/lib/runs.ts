import { type Run, scoredNothing } from '@news/shared';

// The reader is told of a run as a check for new articles.

/** A number of things, as "1 new item" or "3 new items". */
export function count(number: number, one: string, many: string): string {
    return `${String(number)} ${number === 1 ? one : many}`;
}

/** How a run went, in a line. */
export function went(run: Run): string {
    if (run.state === 'running') {
        return 'Checking…';
    }
    if (run.state === 'good') {
        return `All feeds retrieved, ${count(run.newItems ?? 0, 'new item', 'new items')}`;
    }
    if (run.error === null && scoredNothing(run)) {
        // Nothing new is shown until it is seen to, so the reason is said here and not only when the line is opened.
        const [reason] = run.stopped;
        return `No new items could be scored${reason === undefined ? '' : `. ${reason}`}`;
    }
    const failed = run.failedFeeds.length;
    const parts = [
        run.error === null ? null : 'The check did not finish',
        failed === 0
            ? null
            : `${String(failed)}${run.feeds === null ? '' : ` of ${String(run.feeds)}`} ${failed === 1 ? 'feed' : 'feeds'} failed`,
        run.unscored !== null && run.unscored > 0 ? `${count(run.unscored, 'item', 'items')} not scored` : null,
        run.appleFailed.length === 0
            ? null
            : `Apple Podcasts gave nothing for ${count(run.appleFailed.length, 'podcast', 'podcasts')}`,
    ].filter((part) => part !== null);
    if (parts.length > 0) {
        return parts.join(', ');
    }
    return run.stopped.length > 0 ? 'Scoring had trouble' : 'Grouping had trouble';
}
