import { redirect } from '@sveltejs/kit';
import { loadPage } from '#lib/page/api.ts';
import type { PageLoad } from './$types';

/** The page is the reader's alone, so anyone else is sent to log in. */
export const load: PageLoad = async () => {
    const page = await loadPage();
    if (page === null) {
        redirect(307, '/login');
    }
    return page;
};
