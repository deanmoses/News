import {
    API,
    CLOSED,
    type Closed,
    FOUND,
    type Found,
    type ItemState,
    PAGE,
    type Page,
    RUNS,
    type Runs,
} from '@news/shared';
import { getJson, ok, post, send } from '#lib/http.ts';

/** What a request that changes what is closed throws when nobody is logged in. */
export class LoggedOut extends Error {}

/** Throws for a change the server did not make: `LoggedOut` when nobody is logged in, else the server's message. */
async function made(response: Response): Promise<void> {
    if (response.status === 401) {
        throw new LoggedOut('Nobody is logged in');
    }
    await ok(response);
}

/** The page's items and what was left out, or null when nobody is logged in. */
export async function loadPage(): Promise<Page | null> {
    return getJson(API.page, PAGE);
}

/**
 * What the reader read, or would not, as `state` says, latest first: the hundred before `before`, or the latest hundred
 * when it is null. Null when nobody is logged in.
 */
export async function loadClosed(state: ItemState, before: string | null): Promise<Closed | null> {
    const query = new URLSearchParams(before === null ? { state } : { state, before });
    return getJson(`${API.closed}?${query.toString()}`, CLOSED);
}

/** Every item that holds each word of `query`, in the page's sections, or null when nobody is logged in. */
export async function findItems(query: string): Promise<Found | null> {
    return getJson(`${API.search}?${new URLSearchParams({ q: query }).toString()}`, FOUND);
}

/** Records that the reader has read these items, or won't, so they are gone on every device. */
export async function markItems(ids: readonly string[], state: ItemState): Promise<void> {
    await made(await send('PUT', API.itemState, { ids, state }));
}

/** Undoes a mark, so the items show again. */
export async function unmarkItems(ids: readonly string[]): Promise<void> {
    await made(await send('DELETE', API.itemState, { ids }));
}

/** The pipeline's latest runs, or null when nobody is logged in. */
export async function loadRuns(): Promise<Runs | null> {
    return getJson(API.runs, RUNS);
}

/** Starts a run of the pipeline now. Throws the server's reason when it will not, as while one is going. */
export async function startRun(): Promise<void> {
    await ok(await post(API.runs));
}
