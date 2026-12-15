import { type Day, SETTINGS, type Settings, SETTINGS_CHANGES, type SettingsChange } from '@news/shared';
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

const PROGRESS = { name: 'Progress', description: 'Things that got better.', strength: 'priority' } as const;
const DEFAULTS = { endsOn: null, itemCap: null, fedBy: 'feeds', wants: 'trickle', note: null, kinds: null } as const;

beforeEach(async () => {
    await orm(env.DB).insert(schema.user).values({ username: 'ada' });
});

describe('the interests', () => {
    it('need the reader', async () => {
        const response = await call('/api/settings/interests', { method: 'POST', body: JSON.stringify(PROGRESS) });

        expect(response.status).toBe(401);
    });

    it('gain one at the end of the list, with the defaults filled in and the change recorded', async () => {
        await done('POST', 'interests', PROGRESS, 201);

        const added = await done(
            'POST',
            'interests',
            {
                name: 'Example place',
                description: 'Ahead of a trip.',
                strength: 'boost',
                endsOn: '2027-06-30',
                itemCap: 1,
                fedBy: 'both',
                wants: 'briefing',
                note: 'Will pass.',
                why: 'Trip booked for June.',
            },
            201,
        );

        const place = {
            id: 2,
            name: 'Example place',
            description: 'Ahead of a trip.',
            strength: 'boost',
            endsOn: '2027-06-30',
            itemCap: 1,
            fedBy: 'both',
            wants: 'briefing',
            note: 'Will pass.',
            kinds: null,
        };
        expect(added).toStrictEqual(place);
        await expect(settings()).resolves.toMatchObject({ interests: [{ id: 1, ...PROGRESS, ...DEFAULTS }, place] });
        await expect(changes()).resolves.toMatchObject([
            {
                reader: 'ada',
                operation: 'interest.add',
                subject: 'interest',
                subjectId: 2,
                before: null,
                after: { name: 'Example place' },
                why: 'Trip booked for June.',
            },
            { operation: 'interest.add', subjectId: 1, why: null },
        ]);
    });

    it('have one edited: the fields given change, null clears one, and the rest stay', async () => {
        await done('POST', 'interests', { ...PROGRESS, endsOn: '2027-06-30', note: 'Mine.' }, 201);

        const edited = await done('PATCH', 'interests/1', { description: 'Real progress.', endsOn: null });

        expect(edited).toStrictEqual({ id: 1, ...PROGRESS, ...DEFAULTS, description: 'Real progress.', note: 'Mine.' });
        await expect(settings()).resolves.toMatchObject({ interests: [edited] });
        const [change] = await changes();
        expect(change).toMatchObject({
            operation: 'interest.edit',
            subjectId: 1,
            before: { description: 'Things that got better.', endsOn: '2027-06-30' },
            after: { description: 'Real progress.', endsOn: null },
        });
    });

    it('record nothing for an edit that changes nothing', async () => {
        await done('POST', 'interests', PROGRESS, 201);

        await done('PATCH', 'interests/1', { description: PROGRESS.description });
        await done('PUT', 'interests/order', { ids: [1] });

        await expect(changes()).resolves.toHaveLength(1);
    });

    it.for([
        { name: 'a name another has', method: 'POST', path: 'interests', body: PROGRESS, status: 409 },
        { name: 'no strength', method: 'POST', path: 'interests', body: { name: 'A', description: 'B' }, status: 400 },
        { name: 'a key it does not know', method: 'POST', path: 'interests', body: { ...PROGRESS, x: 1 }, status: 400 },
        {
            name: 'a day that is not one',
            method: 'PATCH',
            path: 'interests/1',
            body: { endsOn: 'June' },
            status: 400,
        },
        { name: 'an item cap of none', method: 'PATCH', path: 'interests/1', body: { itemCap: 0 }, status: 400 },
        { name: 'a blank name', method: 'PATCH', path: 'interests/1', body: { name: ' ' }, status: 400 },
        {
            name: 'a rename to a name another has',
            method: 'PATCH',
            path: 'interests/2',
            body: { name: 'Progress' },
            status: 409,
        },
        {
            name: 'an edit of one that is not there',
            method: 'PATCH',
            path: 'interests/9',
            body: { name: 'A' },
            status: 404,
        },
        {
            name: 'a removal of one that is not there',
            method: 'DELETE',
            path: 'interests/9',
            body: undefined,
            status: 404,
        },
    ])('refuse $name', async ({ method, path, body, status }) => {
        await done('POST', 'interests', PROGRESS, 201);
        await done('POST', 'interests', { ...PROGRESS, name: 'Other' }, 201);

        await expect(refused(method, path, body)).resolves.toBe(status);
        await expect(changes()).resolves.toHaveLength(2);
    });

    it('lose one, and the rest keep their order', async () => {
        for (const name of ['First', 'Second', 'Third']) {
            await done('POST', 'interests', { ...PROGRESS, name }, 201);
        }

        await done('DELETE', 'interests/2', { why: 'Passed.' }, 204);

        const { interests } = await settings();
        expect(interests.map(({ name }) => name)).toStrictEqual(['First', 'Third']);
        const [change] = await changes();
        expect(change).toMatchObject({
            operation: 'interest.remove',
            subjectId: 2,
            before: { name: 'Second' },
            after: null,
            why: 'Passed.',
        });
    });

    it('take a new order, and a row added afterwards goes last', async () => {
        for (const name of ['First', 'Second', 'Third']) {
            await done('POST', 'interests', { ...PROGRESS, name }, 201);
        }

        const ordered = await done('PUT', 'interests/order', { ids: [3, 1, 2] });
        await done('POST', 'interests', { ...PROGRESS, name: 'Fourth' }, 201);

        expect(ordered).toMatchObject([{ name: 'Third' }, { name: 'First' }, { name: 'Second' }]);
        const { interests } = await settings();
        expect(interests.map(({ name }) => name)).toStrictEqual(['Third', 'First', 'Second', 'Fourth']);
        const recorded = await changes();
        expect(recorded[1]).toMatchObject({
            operation: 'interest.reorder',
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
            await done('POST', 'interests', { ...PROGRESS, name }, 201);
        }

        await expect(refused('PUT', 'interests/order', { ids })).resolves.toBe(409);
    });
});

describe('the exclusions', () => {
    it('are added, edited, put in order and removed', async () => {
        await done('POST', 'exclusions', { name: 'Sports', description: 'Scores and teams.' }, 201);
        await done('POST', 'exclusions', { name: 'Fast news', description: 'Round-ups.' }, 201);

        await done('PATCH', 'exclusions/1', { description: 'Scores, teams, leagues.', kinds: ['read', 'watch'] });
        await done('PUT', 'exclusions/order', { ids: [2, 1] });

        await expect(settings()).resolves.toMatchObject({
            exclusions: [
                { id: 2, name: 'Fast news', description: 'Round-ups.', kinds: null },
                { id: 1, name: 'Sports', description: 'Scores, teams, leagues.', kinds: ['read', 'watch'] },
            ],
        });

        await done('DELETE', 'exclusions/2', undefined, 204);

        await expect(settings()).resolves.toMatchObject({ exclusions: [{ id: 1 }] });
        const recorded = await changes();
        expect(recorded.map(({ operation }) => operation)).toStrictEqual([
            'exclusion.remove',
            'exclusion.reorder',
            'exclusion.edit',
            'exclusion.add',
            'exclusion.add',
        ]);
    });

    it('refuse a name another has', async () => {
        await done('POST', 'exclusions', { name: 'Sports', description: 'Scores and teams.' }, 201);

        await expect(refused('POST', 'exclusions', { name: 'Sports', description: 'Again.' })).resolves.toBe(409);
    });

    it.for([
        { name: 'no kind', kinds: [] },
        { name: 'a kind twice', kinds: ['read', 'read'] },
        { name: 'a kind there is not', kinds: ['smell'] },
    ])('refuse $name', async ({ kinds }) => {
        const row = { name: 'Sports', description: 'Scores.', kinds };

        await expect(refused('POST', 'exclusions', row)).resolves.toBe(400);
        await expect(refused('POST', 'interests', { ...row, strength: 'boost' })).resolves.toBe(400);
    });
});

describe('the style rules', () => {
    it('are added, edited, put in order and removed', async () => {
        await done('POST', 'style-rules', { body: 'Prefer reported pieces.' }, 201);
        await done('POST', 'style-rules', { body: 'No topic should dominate.' }, 201);

        await done('PATCH', 'style-rules/2', { body: 'No single topic should dominate.' });
        await done('PUT', 'style-rules/order', { ids: [2, 1] });

        await expect(settings()).resolves.toMatchObject({
            styleRules: [
                { id: 2, body: 'No single topic should dominate.' },
                { id: 1, body: 'Prefer reported pieces.' },
            ],
        });

        await done('DELETE', 'style-rules/1', undefined, 204);

        await expect(settings()).resolves.toMatchObject({ styleRules: [{ id: 2 }] });
        await expect(changes()).resolves.toMatchObject([
            { operation: 'style_rule.remove', subject: 'style_rule' },
            { operation: 'style_rule.reorder' },
            { operation: 'style_rule.edit' },
            { operation: 'style_rule.add' },
            { operation: 'style_rule.add' },
        ]);
    });

    it('refuse a blank one', async () => {
        await expect(refused('POST', 'style-rules', { body: ' ' })).resolves.toBe(400);
    });
});

describe('the examples', () => {
    beforeEach(async () => {
        const database = orm(env.DB);
        await database
            .insert(schema.source)
            .values({ id: 1, name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read' });
        await database.insert(schema.item).values({
            id: '0123456789',
            sourceId: 1,
            title: 'The best road ever built',
            link: 'https://paper.example/road',
            publishedOn: '2026-12-01' as Day,
        });
    });

    it('are added by title, edited, put in order and removed', async () => {
        await done('POST', 'examples', { title: 'A listicle', verdict: 'disliked' }, 201);
        await done('POST', 'examples', { title: 'A long read', verdict: 'liked', note: 'The model piece.' }, 201);

        await done('PATCH', 'examples/1', { note: 'Thin.' });
        await done('PATCH', 'examples/2', { note: null });
        await done('PUT', 'examples/order', { ids: [2, 1] });

        await expect(settings()).resolves.toMatchObject({
            examples: [
                { id: 2, title: 'A long read', verdict: 'liked', note: null, itemId: null },
                { id: 1, title: 'A listicle', verdict: 'disliked', note: 'Thin.', itemId: null },
            ],
        });

        await done('DELETE', 'examples/1', undefined, 204);

        await expect(settings()).resolves.toMatchObject({ examples: [{ id: 2 }] });
    });

    it('take the title of the collected item one is, unless given their own', async () => {
        const first = await done('POST', 'examples', { itemId: '0123456789', verdict: 'liked' }, 201);
        const second = await done(
            'POST',
            'examples',
            { itemId: '0123456789', title: 'The road piece', verdict: 'liked' },
            201,
        );

        expect(first).toMatchObject({ title: 'The best road ever built', itemId: '0123456789' });
        expect(second).toMatchObject({ title: 'The road piece', itemId: '0123456789' });
    });

    it.for([
        { name: 'neither a title nor an item', body: { verdict: 'liked' } },
        { name: 'an item that was never collected', body: { itemId: 'abcdef0123', verdict: 'liked' } },
        { name: 'a verdict that is not one', body: { title: 'A piece', verdict: 'fine' } },
    ])('refuse $name', async ({ body }) => {
        await expect(refused('POST', 'examples', body)).resolves.toBe(400);
        await expect(settings()).resolves.toMatchObject({ examples: [] });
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
