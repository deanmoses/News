import { ALL_SOURCES, API, type AllSources } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { getJson } from '#lib/http.ts';
import type { PageLoad } from './$types';

/** Who follows what is for users alone to see, so anyone else is sent to log in. */
export const load: PageLoad = async (): Promise<AllSources> => {
    const sources = await getJson(API.sources, ALL_SOURCES);
    if (sources === null) {
        redirect(307, '/login');
    }
    return sources;
};
