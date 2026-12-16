import { type Run, scoredNothing, type Trouble } from '@news/shared';
import { displayDate } from './dates.ts';

// The user is told of a run as a check for new articles.

/** A number of things, as "1 new story" or "3 new stories". */
export function count(number: number, one: string, many: string): string {
    return `${String(number)} ${number === 1 ? one : many}`;
}

/** How a run went, in a line. */
export function went(run: Run): string {
    if (run.state === 'running') {
        return 'Checking…';
    }
    if (run.state === 'good') {
        return count(run.newItems ?? 0, 'new story', 'new stories');
    }
    if (run.error === null && scoredNothing(run)) {
        // Nothing new is shown until it is seen to, so the reason is said here and not only when the line is opened.
        const [reason] = run.stopped;
        return `No new stories could be scored${reason === undefined ? '' : `. ${reason}`}`;
    }
    const parts = [
        run.error === null ? null : 'The check did not finish',
        run.unscored !== null && run.unscored > 0 ? `${count(run.unscored, 'story', 'stories')} not scored` : null,
    ].filter((part) => part !== null);
    if (parts.length > 0) {
        return parts.join(', ');
    }
    return 'Grouping had trouble';
}

/** What is wrong with a source, in a line. */
export function trouble({ subject, error, since, hasAnswered }: Trouble): string {
    if (subject === 'apple') {
        return `No episodes from Apple Podcasts since ${displayDate(since)}: ${error}`;
    }
    return hasAnswered ? `No answer since ${displayDate(since)}: ${error}` : `Has never answered: ${error}`;
}
