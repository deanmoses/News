// What the reading view says as the user arrives at it from a page that has just done something, as the trial's page
// has when a trial is accepted there: that page is gone by then, and the note is the reading view's to show.

let waiting: string | null = null;

/** Has the reading view say `message` the next time it is drawn. */
export function sayOnArrival(message: string): void {
    waiting = message;
}

/** What the reading view is to say as it is drawn, once; null when nothing. */
export function takeArrival(): string | null {
    const message = waiting;
    waiting = null;
    return message;
}
