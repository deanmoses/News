import { API, PEOPLE, type People } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { getJson } from '#lib/http.ts';
import type { PageLoad } from './$types';

/** Who is here is for users alone to see, so anyone else is sent to log in. */
export const load: PageLoad = async (): Promise<People> => {
    const people = await getJson(API.people, PEOPLE);
    if (people === null) {
        redirect(307, '/login');
    }
    return people;
};
