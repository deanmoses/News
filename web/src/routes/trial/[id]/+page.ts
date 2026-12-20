import { API, RESCORE_COUNT, type Trial } from '@news/shared';
import { redirect } from '@sveltejs/kit';
import { getJson } from '#lib/http.ts';
import { loadTrial } from '#lib/reading-view/api.ts';
import type { PageLoad } from './$types';

/** What the trial's page is drawn from. */
export interface Tried {
    id: number;
    /** The trial, or `gone` when the address names one that is not the user's, or no longer is. */
    trial: Trial | 'gone';
    /** How many stories a trial that is scoring has to score, to say how long it takes; null when that is not known. */
    toScore: number | null;
}

/** How many stories the trial scores: what scoring the reading view again would. Null when it cannot be told. */
async function countToScore(): Promise<number | null> {
    try {
        return (await getJson(`${API.rescore}?scope=readingView`, RESCORE_COUNT))?.items ?? null;
    } catch {
        return null;
    }
}

/** A trial is the user's alone to see, so anyone else is sent to log in. */
export const load: PageLoad = async ({ params }): Promise<Tried> => {
    const id = /^[1-9]\d*$/v.test(params.id) ? Number(params.id) : 0;
    const trial = await loadTrial(id);
    if (trial === null) {
        redirect(307, '/login');
    }
    return {
        id,
        trial: trial ?? 'gone',
        toScore: trial?.state === 'scoring' ? await countToScore() : null,
    };
};
