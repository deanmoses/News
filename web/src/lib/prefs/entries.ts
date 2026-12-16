import { API, type Dislike, type Like, SETTINGS } from '@news/shared';
import * as valibot from 'valibot';
import { ok, okJson, send } from '#lib/http.ts';

// The user's likes and dislikes, and what changes them. The two lists differ only in that a like can have a last day.

/** A like or a dislike. */
export type Entry = Dislike & Partial<Pick<Like, 'endsOn' | 'note'>>;

/** What the user says of one. */
export type Fields = Omit<Entry, 'id'>;

const LISTS = {
    like: { path: API.settingsLikes, shape: SETTINGS.entries.likes.item },
    dislike: { path: API.settingsDislikes, shape: SETTINGS.entries.dislikes.item },
} as const;

/** Which list. */
export type What = keyof typeof LISTS;

/** Adds one at the end of its list, and answers it. */
export async function addEntry(what: What, fields: Fields): Promise<Entry> {
    const { path, shape } = LISTS[what];
    return valibot.parse(shape, await okJson(await send('POST', path, fields)));
}

/**
 * Edits one, and answers it as it now is. Only what differs from `was` is sent, so that anything else changed meanwhile,
 * as by the user's AI, stands.
 */
export async function editEntry(what: What, was: Entry, fields: Fields): Promise<Entry> {
    const { path, shape } = LISTS[what];
    const before = new Map<string, unknown>(Object.entries(was));
    const changed = Object.entries(fields).filter(
        ([field, value]) => JSON.stringify(value) !== JSON.stringify(before.get(field)),
    );
    if (changed.length === 0) {
        return was;
    }
    return valibot.parse(
        shape,
        await okJson(await send('PATCH', `${path}/${String(was.id)}`, Object.fromEntries(changed))),
    );
}

export async function removeEntry(what: What, id: number): Promise<void> {
    await ok(await send('DELETE', `${LISTS[what].path}/${String(id)}`, {}));
}

/** Puts a list in the order of `entries`, which the server refuses when the list is no longer made of them. */
export async function orderEntries(what: What, entries: readonly Entry[]): Promise<void> {
    const response = await send('PUT', `${LISTS[what].path}/order`, { ids: entries.map(({ id }) => id) });
    if (response.status === 409) {
        throw new Error('The list was changed somewhere else, so the new order was not saved. This is how it is now.');
    }
    await ok(response);
}
