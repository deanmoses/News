import { goto } from '$app/navigation';
import { page } from '$app/state';
import { searchHref, tabHref, trialOf } from './place.ts';

// Going into the search and out of it. Everything else in the reading view is a plain link, and each is a step of the
// browser's history that Back undoes.

/** Opens the search, as a step that says the reading view made it, so that leaving the search can go back. */
export function openSearch(): void {
    void goto(searchHref('', trialOf(page.url)), { state: { isStep: true }, persistState: true });
}

/**
 * Leaves the search for where it was opened from, as Back would, or for the first tab when the reader came to it from
 * outside the reading view.
 */
export function leaveSearch(): void {
    if (page.state.isStep === true) {
        history.back();
    } else {
        void goto(tabHref('read', trialOf(page.url)), { replace: true });
    }
}

/** Has the address hold what the search box does, in place of what it held: typing is no step of its own. */
export function addressSearch(query: string): void {
    void goto(searchHref(query, trialOf(page.url)), {
        replace: true,
        reset: false,
        state: page.state,
        persistState: true,
    });
}
