/** How long the reading view must have been out of sight before coming back to it fetches it again. */
const AWAY_MS = 10 * 60 * 1000;

/** The part of `document` this needs, so a test can stand in for it. */
export interface Visible extends EventTarget {
    readonly visibilityState: DocumentVisibilityState;
}

/** What a test changes; the reading view uses the defaults. */
export interface ReturnOptions {
    page?: Visible;
    view?: EventTarget;
    awayMs?: number;
    now?: () => number;
}

/**
 * Calls `onreturn` when the reader comes back to the reading view after it was out of sight for at least `awayMs`:
 * switching back to the tab or app, unlocking the iPad, or the browser restoring the page from its cache. So one left
 * open overnight shows the morning's run, and items cleared on another device go, without anything changing while it is
 * being read. Answers a function that stops listening.
 */
export function onReturn(
    onreturn: () => void,
    { page = document, view = window, awayMs = AWAY_MS, now = Date.now }: ReturnOptions = {},
): () => void {
    let hiddenAt: number | null = null;

    function hide(): void {
        hiddenAt ??= now();
    }

    function back(): void {
        if (hiddenAt !== null && now() - hiddenAt >= awayMs) {
            onreturn();
        }
        hiddenAt = null;
    }

    function visibility(): void {
        if (page.visibilityState === 'hidden') hide();
        else back();
    }

    function pageshow(event: Event): void {
        if ('persisted' in event && event.persisted === true) back();
    }

    page.addEventListener('visibilitychange', visibility);
    view.addEventListener('pagehide', hide);
    view.addEventListener('pageshow', pageshow);
    return () => {
        page.removeEventListener('visibilitychange', visibility);
        view.removeEventListener('pagehide', hide);
        view.removeEventListener('pageshow', pageshow);
    };
}
