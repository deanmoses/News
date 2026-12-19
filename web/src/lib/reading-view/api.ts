import {
    API,
    CLOSED,
    type Closed,
    FOUND,
    type Found,
    type ItemState,
    type Place,
    READING_VIEW,
    type ReadingView,
    RUNS,
    type Runs,
    type SourceKind,
    TRIAL,
    type Trial,
    WHAT_WE_READ,
    type WhatWeRead,
} from '@news/shared';
import * as valibot from 'valibot';
import { getJson, ok, okJson, post, send } from '#lib/http.ts';

/** What a request that changes what is closed throws when nobody is logged in. */
export class LoggedOut extends Error {}

/** Throws for a change the server did not make: `LoggedOut` when nobody is logged in, else the server's message. */
async function made(response: Response): Promise<void> {
    if (response.status === 401) {
        throw new LoggedOut('Nobody is logged in');
    }
    await ok(response);
}

/** Whether the answer to what `app.html` asked has been taken. It is as old as the page, so it is good for once. */
let isEarlyTaken = false;

/**
 * The reading view's items and what was left out, or null when nobody is logged in. The first call takes the answer to
 * what `app.html` asked as the page arrived.
 */
export async function loadReadingView(): Promise<ReadingView | null> {
    const asked = isEarlyTaken ? undefined : window.askedEarly;
    isEarlyTaken = true;
    return getJson(API.readingView, READING_VIEW, asked);
}

/**
 * What the user read of one tab, or would not, as `state` says, latest first: the hundred before `before`, or the latest hundred
 * when it is null. Null when nobody is logged in.
 */
export async function loadClosed(state: ItemState, tab: SourceKind, before: string | null): Promise<Closed | null> {
    const query = new URLSearchParams(before === null ? { state, tab } : { state, tab, before });
    return getJson(`${API.closed}?${query.toString()}`, CLOSED);
}

/** Every item that holds each word of `query`, in the reading view's sections, or null when nobody is logged in. */
export async function findItems(query: string): Promise<Found | null> {
    return getJson(`${API.search}?${new URLSearchParams({ q: query }).toString()}`, FOUND);
}

/** What everyone here has read, the part that starts at `from`, or null when nobody is logged in. */
export async function loadWhatWeRead(from = 0): Promise<WhatWeRead | null> {
    return getJson(`${API.whatWeRead}?from=${String(from)}`, WHAT_WE_READ);
}

/**
 * Records that the user has read these items, or won't, so they are gone on every device, and where they were when
 * they said so, when that is known. One that only takes a restore back says so, and is not counted as a time the user
 * closed something.
 */
export async function markItems(
    ids: readonly string[],
    state: ItemState,
    place: Place | null = null,
    isUndo = false,
): Promise<void> {
    const body = { ids, state, ...(place === null ? {} : { place }), ...(isUndo ? { isUndo } : {}) };
    await made(await send('PUT', API.itemState, body));
}

/**
 * Undoes a mark, so the items show again, which is counted as a time the user restored something. One that only takes
 * a close back (`undo`) is not counted, and What We're Reading taking back that the user read them (`retract`) is
 * counted apart.
 */
export async function unmarkItems(
    ids: readonly string[],
    as: 'restore' | 'retract' | 'undo' = 'restore',
): Promise<void> {
    await made(await send('DELETE', API.itemState, as === 'restore' ? { ids } : { ids, as }));
}

/** The pipeline's latest runs, or null when nobody is logged in. */
export async function loadRuns(): Promise<Runs | null> {
    return getJson(API.runs, RUNS);
}

/** Starts a run of the pipeline now. Throws the server's reason when it will not, as while one is going. */
export async function startRun(): Promise<void> {
    await ok(await post(API.runs));
}

/** What a trial's page could not be shown for. */
const NOT_FOUND = 404;

/**
 * The user's trial of the preferences, when it is the one with `id`: undefined when they have none or have another
 * since, and null when nobody is logged in.
 */
export async function loadTrial(id: number): Promise<Trial | null | undefined> {
    const response = await fetch(API.trial, { headers: { accept: 'application/json' } });
    if (response.status === NOT_FOUND) {
        return undefined;
    }
    if (response.status === 401) {
        return null;
    }
    const trial = valibot.parse(TRIAL, await okJson(response));
    return trial.id === id ? trial : undefined;
}

/** The reading view as it would be under the user's trial, or null when nobody is logged in. */
export async function loadTrialReadingView(): Promise<ReadingView | null> {
    return getJson(API.trialReadingView, READING_VIEW);
}

/** Makes the trial's proposal the preferences, and the reading view the one the trial showed. */
export async function acceptTrial(): Promise<void> {
    await ok(await post(API.trialAccept));
}

/** Removes the trial, which changes nothing else. */
export async function rejectTrial(): Promise<void> {
    await ok(await send('DELETE', API.trial));
}
