import { API, SETTINGS, type Settings } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { getJson } from '#lib/http.ts';
import type { PageLoad } from './$types';

/** The preferences are the reader's alone to see, so anyone else is sent to log in. */
export const load: PageLoad = async (): Promise<Pick<Settings, 'about' | 'likes' | 'dislikes'>> => {
    const settings = await getJson(API.settings, SETTINGS);
    if (settings === null) {
        redirect(307, '/login');
    }
    const { about, likes, dislikes } = settings;
    return { about, likes, dislikes };
};
