import type { Page } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { loadPage, loadTrial, loadTrialPage } from '#lib/page/api.ts';
import { trialOf } from '#lib/page/place.ts';
import type { PageLoad } from './$types';

/** The trial the page is shown under: `gone` when the address names one that is no longer the reader's. */
export type Preview = { id: number; note: string | null; state: 'scoring' | 'ready' | 'failed' } | 'gone' | null;

/**
 * The page is the reader's alone, so anyone else is sent to log in. An address that names a trial of the preferences
 * loads the page as it would be under it. The address is read without depending on it, so going from tab to tab does
 * not load the page again: a preview is left by loading the page afresh.
 */
export const load: PageLoad = async ({ url, untrack }): Promise<Page & { preview: Preview }> => {
    const id = untrack(() => trialOf(url));
    const trial = id === null ? undefined : await loadTrial(id);
    const page = trial === null ? null : await (trial === undefined ? loadPage() : loadTrialPage());
    if (page === null) {
        redirect(307, '/login');
    }
    if (trial === undefined || trial === null) {
        return { ...page, preview: id === null ? null : 'gone' };
    }
    return { ...page, preview: { id: trial.id, note: trial.note, state: trial.state } };
};
