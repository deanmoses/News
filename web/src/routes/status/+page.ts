import { redirect } from '@sveltejs/kit';
import { loadRuns } from '#lib/reading-view/api.ts';
import type { PageLoad } from './$types';

/** The runs are the reader's alone to see, so anyone else is sent to log in. */
export const load: PageLoad = async () => {
    const runs = await loadRuns();
    if (runs === null) {
        redirect(307, '/login');
    }
    return runs;
};
