import { redirect } from '@sveltejs/kit';
import { currentReader } from '#lib/auth/passkeys.ts';
import type { PageLoad } from './$types';

/** The page is the reader's alone, so anyone else is sent to log in. */
export const load: PageLoad = async () => {
    if ((await currentReader()) === null) {
        redirect(307, '/login');
    }
};
