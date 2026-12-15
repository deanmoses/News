import type { ReadingView } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { loadReadingView, loadTrial, loadTrialReadingView } from '#lib/reading-view/api.ts';
import { trialOf } from '#lib/reading-view/place.ts';
import type { PageLoad } from './$types';

/** The trial the reading view is shown under: `gone` when the address names one that is no longer the reader's. */
export type Preview = { id: number; note: string | null; state: 'scoring' | 'ready' | 'failed' } | 'gone' | null;

/**
 * The reading view is the reader's alone, so anyone else is sent to log in. An address that names a trial of the
 * preferences loads the reading view as it would be under it. The address is read without depending on it, so going
 * from tab to tab does not load the reading view again: a preview is left by loading the reading view afresh.
 */
export const load: PageLoad = async ({ url, untrack }): Promise<ReadingView & { preview: Preview }> => {
    const id = untrack(() => trialOf(url));
    const trial = id === null ? undefined : await loadTrial(id);
    const view = trial === null ? null : await (trial === undefined ? loadReadingView() : loadTrialReadingView());
    if (view === null) {
        redirect(307, '/login');
    }
    if (trial === undefined || trial === null) {
        return { ...view, preview: id === null ? null : 'gone' };
    }
    return { ...view, preview: { id: trial.id, note: trial.note, state: trial.state } };
};
