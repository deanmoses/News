import { SETTINGS, type Settings, SETTINGS_CHANGES, type SettingsChange } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { call, callAsReader } from '../helpers';

async function send(method: string, path: string, body?: unknown): Promise<Response> {
    return callAsReader(`/api/settings/${path}`, {
        method,
        headers: { 'content-type': 'application/json', origin: 'http://localhost:8787' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
}

/** What an operation answered, which it must have done with `status`. */
async function done(method: string, path: string, body?: unknown, status = 200): Promise<unknown> {
    const response = await send(method, path, body);
    expect(response.status).toBe(status);
    return status === 204 ? null : response.json();
}

async function refused(method: string, path: string, body?: unknown): Promise<number> {
    const response = await send(method, path, body);
    await response.body?.cancel();
    return response.status;
}

async function settings(): Promise<Settings> {
    const response = await callAsReader('/api/settings');
    return valibot.parse(SETTINGS, await response.json());
}

async function changes(): Promise<SettingsChange[]> {
    const response = await callAsReader('/api/settings/changes');
    return valibot.parse(SETTINGS_CHANGES, await response.json()).changes;
}

const PROGRESS = { name: 'Progress', description: 'Things that got better.' } as const;
const DEFAULTS = { endsOn: null, note: null, kinds: null } as const;

beforeEach(async () => {
    await orm(env.DB).insert(schema.user).values({ username: 'ada' });
});

describe('the likes', () => {
    it('need the reader', async () => {
        const response = await call('/api/settings/likes', { method: 'POST', body: JSON.stringify(PROGRESS) });

        expect(response.status).toBe(401);
    });

    it('gain one at the end of the list, with the defaults filled in and the change recorded', async () => {
        await done('POST', 'likes', PROGRESS, 201);

        const added = await done(
            'POST',
            'likes',
            {
                name: 'Example place',
                description: 'Ahead of a trip.',
                endsOn: '2027-06-30',
                note: 'Will pass.',
                why: 'Trip booked for June.',
            },
            201,
        );

        const place = {
            id: 2,
            name: 'Example place',
            description: 'Ahead of a trip.',
            endsOn: '2027-06-30',
            note: 'Will pass.',
            kinds: null,
        };
        expect(added).toStrictEqual(place);
        await expect(settings()).resolves.toMatchObject({ likes: [{ id: 1, ...PROGRESS, ...DEFAULTS }, place] });
        await expect(changes()).resolves.toMatchObject([
            {
                reader: 'ada',
                operation: 'like.add',
                subject: 'like',
                subjectId: 2,
                before: null,
                after: { name: 'Example place' },
                why: 'Trip booked for June.',
            },
            { operation: 'like.add', subjectId: 1, why: null },
        ]);
    });

    it('have one edited: the fields given change, null clears one, and the rest stay', async () => {
        await done('POST', 'likes', { ...PROGRESS, endsOn: '2027-06-30', note: 'Mine.' }, 201);

        const edited = await done('PATCH', 'likes/1', { description: 'Real progress.', endsOn: null });

        expect(edited).toStrictEqual({ id: 1, ...PROGRESS, ...DEFAULTS, description: 'Real progress.', note: 'Mine.' });
        await expect(settings()).resolves.toMatchObject({ likes: [edited] });
        const [change] = await changes();
        expect(change).toMatchObject({
            operation: 'like.edit',
            subjectId: 1,
            before: { description: 'Things that got better.', endsOn: '2027-06-30' },
            after: { description: 'Real progress.', endsOn: null },
        });
    });

    it('record nothing for an edit that changes nothing', async () => {
        await done('POST', 'likes', PROGRESS, 201);

        await done('PATCH', 'likes/1', { description: PROGRESS.description });
        await done('PUT', 'likes/order', { ids: [1] });

        await expect(changes()).resolves.toHaveLength(1);
    });

    it.for([
        { name: 'a name another has', method: 'POST', path: 'likes', body: PROGRESS, status: 409 },
        { name: 'no description', method: 'POST', path: 'likes', body: { name: 'A' }, status: 400 },
        { name: 'a key it does not know', method: 'POST', path: 'likes', body: { ...PROGRESS, x: 1 }, status: 400 },
        {
            name: 'a day that is not one',
            method: 'PATCH',
            path: 'likes/1',
            body: { endsOn: 'June' },
            status: 400,
        },
        { name: 'a blank name', method: 'PATCH', path: 'likes/1', body: { name: ' ' }, status: 400 },
        {
            name: 'a rename to a name another has',
            method: 'PATCH',
            path: 'likes/2',
            body: { name: 'Progress' },
            status: 409,
        },
        {
            name: 'an edit of one that is not there',
            method: 'PATCH',
            path: 'likes/9',
            body: { name: 'A' },
            status: 404,
        },
        {
            name: 'a removal of one that is not there',
            method: 'DELETE',
            path: 'likes/9',
            body: undefined,
            status: 404,
        },
    ])('refuse $name', async ({ method, path, body, status }) => {
        await done('POST', 'likes', PROGRESS, 201);
        await done('POST', 'likes', { ...PROGRESS, name: 'Other' }, 201);

        await expect(refused(method, path, body)).resolves.toBe(status);
        await expect(changes()).resolves.toHaveLength(2);
    });

    it('lose one, and the rest keep their order', async () => {
        for (const name of ['First', 'Second', 'Third']) {
            await done('POST', 'likes', { ...PROGRESS, name }, 201);
        }

        await done('DELETE', 'likes/2', { why: 'Passed.' }, 204);

        const { likes } = await settings();
        expect(likes.map(({ name }) => name)).toStrictEqual(['First', 'Third']);
        const [change] = await changes();
        expect(change).toMatchObject({
            operation: 'like.remove',
            subjectId: 2,
            before: { name: 'Second' },
            after: null,
            why: 'Passed.',
        });
    });

    it('take a new order, and a row added afterwards goes last', async () => {
        for (const name of ['First', 'Second', 'Third']) {
            await done('POST', 'likes', { ...PROGRESS, name }, 201);
        }

        const ordered = await done('PUT', 'likes/order', { ids: [3, 1, 2] });
        await done('POST', 'likes', { ...PROGRESS, name: 'Fourth' }, 201);

        expect(ordered).toMatchObject([{ name: 'Third' }, { name: 'First' }, { name: 'Second' }]);
        const { likes } = await settings();
        expect(likes.map(({ name }) => name)).toStrictEqual(['Third', 'First', 'Second', 'Fourth']);
        const recorded = await changes();
        expect(recorded[1]).toMatchObject({
            operation: 'like.reorder',
            subjectId: null,
            before: [1, 2, 3],
            after: [3, 1, 2],
        });
    });

    it.for([
        { name: 'one missing', ids: [1, 2] },
        { name: 'one twice', ids: [1, 2, 2] },
        { name: 'one that is not of the list', ids: [1, 2, 9] },
    ])('refuse an order with $name', async ({ ids }) => {
        for (const name of ['First', 'Second', 'Third']) {
            await done('POST', 'likes', { ...PROGRESS, name }, 201);
        }

        await expect(refused('PUT', 'likes/order', { ids })).resolves.toBe(409);
    });
});

describe('the dislikes', () => {
    it('are added, edited, put in order and removed', async () => {
        await done('POST', 'dislikes', { name: 'Sports', description: 'Scores and teams.' }, 201);
        await done('POST', 'dislikes', { name: 'Fast news', description: 'Round-ups.' }, 201);

        await done('PATCH', 'dislikes/1', { description: 'Scores, teams, leagues.', kinds: ['read', 'watch'] });
        await done('PUT', 'dislikes/order', { ids: [2, 1] });

        await expect(settings()).resolves.toMatchObject({
            dislikes: [
                { id: 2, name: 'Fast news', description: 'Round-ups.', kinds: null },
                { id: 1, name: 'Sports', description: 'Scores, teams, leagues.', kinds: ['read', 'watch'] },
            ],
        });

        await done('DELETE', 'dislikes/2', undefined, 204);

        await expect(settings()).resolves.toMatchObject({ dislikes: [{ id: 1 }] });
        const recorded = await changes();
        expect(recorded.map(({ operation }) => operation)).toStrictEqual([
            'dislike.remove',
            'dislike.reorder',
            'dislike.edit',
            'dislike.add',
            'dislike.add',
        ]);
    });

    it('refuse a name another has', async () => {
        await done('POST', 'dislikes', { name: 'Sports', description: 'Scores and teams.' }, 201);

        await expect(refused('POST', 'dislikes', { name: 'Sports', description: 'Again.' })).resolves.toBe(409);
    });

    it.for([
        { name: 'no kind', kinds: [] },
        { name: 'a kind twice', kinds: ['read', 'read'] },
        { name: 'a kind there is not', kinds: ['smell'] },
    ])('refuse $name', async ({ kinds }) => {
        const row = { name: 'Sports', description: 'Scores.', kinds };

        await expect(refused('POST', 'dislikes', row)).resolves.toBe(400);
        await expect(refused('POST', 'likes', row)).resolves.toBe(400);
    });
});

describe('the text about the reader', () => {
    it('is set, changed and taken away, each recorded with what it was', async () => {
        await expect(done('PUT', 'about', { about: ' Reads slowly. ' })).resolves.toStrictEqual({
            about: 'Reads slowly.',
        });
        await done('PUT', 'about', { about: 'Reads fast.', why: 'Changed pace.' });
        await done('PUT', 'about', { about: 'Reads fast.' });
        await expect(settings()).resolves.toMatchObject({ about: 'Reads fast.' });

        await expect(done('DELETE', 'about', {})).resolves.toStrictEqual({ about: null });

        await expect(settings()).resolves.toMatchObject({ about: null });
        await expect(changes()).resolves.toMatchObject([
            { operation: 'about.remove', subject: 'about', before: { about: 'Reads fast.' }, after: null },
            { operation: 'about.set', after: { about: 'Reads fast.' }, why: 'Changed pace.' },
            { operation: 'about.set', subjectId: null, before: null, after: { about: 'Reads slowly.' } },
        ]);
    });

    it.for([{ about: ' ' }, {}, { about: null }, { about: 'A', x: 1 }])('refuses %o', async (body) => {
        await expect(refused('PUT', 'about', body)).resolves.toBe(400);
    });
});
