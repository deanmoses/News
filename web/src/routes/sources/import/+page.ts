import { API, AUTH_STATUS } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { getJson } from '#lib/http.ts';
import type { PageLoad } from './$types';

/** Only a user can import anything, so anyone else is sent to log in. */
export const load: PageLoad = async (): Promise<void> => {
    const status = await getJson(API.authStatus, AUTH_STATUS);
    if ((status?.username ?? null) === null) {
        redirect(307, '/login');
    }
};
