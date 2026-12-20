import type { ReadingView } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { loadReadingView, loadTrial, loadTrialReadingView } from '#lib/reading-view/api.ts';
import { trialHref, trialOf } from '#lib/reading-view/place.ts';
import type { LayoutLoad } from './$types';

/** The trial the reading view is shown under: `gone` when the address names one that is no longer the user's. */
export type Preview = { id: number; note: string | null; state: 'ready' } | 'gone' | null;

/**
 * The reading view is the user's alone, so anyone else is sent to log in. An address that names a trial of the
 * preferences loads the reading view as it would be under it. Until that trial is scored there is no such reading
 * view, only the user's own, which must not pass for it: the trial's own page says how it is going. The address is read
 * without depending on it, so going from tab to tab, or to the search, does not load the reading view again.
 */
export const load: LayoutLoad = async ({ url, untrack }): Promise<ReadingView & { preview: Preview }> => {
    const id = untrack(() => trialOf(url));
    const trial = id === null ? undefined : await loadTrial(id);
    if (trial !== undefined && trial !== null && trial.state !== 'ready') {
        redirect(307, trialHref(trial.id));
    }
    const view = trial === null ? null : await (trial === undefined ? loadReadingView() : loadTrialReadingView());
    if (view === null) {
        redirect(307, '/login');
    }
    if (trial === undefined || trial === null) {
        return { ...view, preview: id === null ? null : 'gone' };
    }
    return { ...view, preview: { id: trial.id, note: trial.note, state: 'ready' } };
};
