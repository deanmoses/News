import { API, CONNECTIONS, type Connections } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { getJson } from '#lib/http.ts';
import type { PageLoad } from './$types';

/** What the reader has connected is theirs alone to see, so anyone else is sent to log in. */
export const load: PageLoad = async (): Promise<Connections> => {
    const connections = await getJson(API.connections, CONNECTIONS);
    if (connections === null) {
        redirect(307, '/login');
    }
    return connections;
};
