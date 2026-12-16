import type { WhatWeRead } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { loadWhatWeRead } from '#lib/reading-view/api.ts';
import type { PageLoad } from './$types';

/** What people read is for users alone to see, so anyone else is sent to log in. */
export const load: PageLoad = async (): Promise<WhatWeRead> => {
    const first = await loadWhatWeRead();
    if (first === null) {
        redirect(307, '/login');
    }
    return first;
};
