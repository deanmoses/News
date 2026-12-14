import { API, type ItemState, PAGE, type Page, RUNS, type Runs } from '@news/shared';
import * as valibot from 'valibot';
import { post, serverMessage } from '#lib/auth/api.ts';

/** The page's items and what was left out, or null when nobody is logged in. */
export async function loadPage(): Promise<Page | null> {
    const response = await fetch(API.page, { headers: { accept: 'application/json' } });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error(await serverMessage(response));
    return valibot.parse(PAGE, await response.json());
}

/** Records that the reader has read these items, or won't, so they are gone on every device. */
export async function markItems(ids: readonly string[], state: ItemState): Promise<void> {
    await write('PUT', { ids, state });
}

/** Undoes a mark, so the items show again. */
export async function unmarkItems(ids: readonly string[]): Promise<void> {
    await write('DELETE', { ids });
}

async function write(method: 'PUT' | 'DELETE', body: unknown): Promise<void> {
    const response = await fetch(API.itemState, {
        method,
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(await serverMessage(response));
}

/** The pipeline's latest runs, or null when nobody is logged in. */
export async function loadRuns(): Promise<Runs | null> {
    const response = await fetch(API.runs, { headers: { accept: 'application/json' } });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error(await serverMessage(response));
    return valibot.parse(RUNS, await response.json());
}

/** Starts a run of the pipeline now. Throws the server's reason when it will not, as while one is going. */
export async function startRun(): Promise<void> {
    const response = await post(API.runs);
    if (!response.ok) throw new Error(await serverMessage(response));
}
