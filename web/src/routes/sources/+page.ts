import { API, SETTINGS, type Source } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { getJson } from '#lib/http.ts';
import type { PageLoad } from './$types';

/** The sources are the reader's alone to see, so anyone else is sent to log in. */
export const load: PageLoad = async (): Promise<{ sources: Source[] }> => {
    const settings = await getJson(API.settings, SETTINGS);
    if (settings === null) {
        redirect(307, '/login');
    }
    return { sources: settings.sources };
};
