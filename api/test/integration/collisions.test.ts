import { SETTINGS, SETTINGS_CHANGES, type Settings, type SettingsChange } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { type Change, Refused } from '../../src/settings/changes';
import { type Decided, changeSettings } from '../../src/settings/save';
import { interrupted } from '../collide';
import { ORIGIN, addFollows, addUser, callAsUser } from '../helpers';

// Two changes to the settings at once. `interrupted()` has the second stored between the first's read and its write.

const FEED = { name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read', cadence: 'weekly' } as const;
const CANALS = { name: 'Canals', description: 'Any canal.' };

type Who = 'ada' | 'grace';

/** The status an operation answered with, and its answer. */
async function change(
    method: string,
    path: string,
    body: unknown,
    { who = 'ada', through = env.DB }: { who?: Who; through?: D1Database } = {},
): Promise<{ status: number; answer: unknown }> {
    const response = await callAsUser(
        `/api/settings/${path}`,
        { method, headers: { origin: ORIGIN }, body: JSON.stringify(body) },
        who,
        { DB: through },
    );
    return { status: response.status, answer: response.status === 204 ? null : await response.json() };
}

async function settings(who: Who = 'ada'): Promise<Settings> {
    const response = await callAsUser('/api/settings', {}, who);
    return valibot.parse(SETTINGS, await response.json());
}

/** The user's changes, the earliest first. */
async function changes(who: Who = 'ada'): Promise<SettingsChange[]> {
    const response = await callAsUser('/api/settings/changes', {}, who);
    return valibot.parse(SETTINGS_CHANGES, await response.json()).changes.toReversed();
}

beforeEach(async () => {
    await addUser('ada');
    await addUser('grace');
});

describe('a feed two users add at once', () => {
    beforeEach(() => {
        vi.spyOn(globalThis, 'fetch').mockImplementation(
            async () =>
                new Response(
                    `<?xml version="1.0"?><rss version="2.0"><channel><title>Paper</title><item><title>A piece</title>
<link>https://paper.example/a</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`,
                    { headers: { 'Content-Type': 'application/rss+xml' } },
                ),
        );
    });

    it('is added once, and both follow it', async () => {
        const DB = interrupted(async () => change('POST', 'sources', { ...FEED, name: 'The Paper' }, { who: 'grace' }));

        const added = await change('POST', 'sources', FEED, { through: DB });

        expect(added).toMatchObject({ status: 201, answer: { id: 1, name: 'The Paper', active: true } });
        await expect(settings('ada')).resolves.toMatchObject({ sources: [{ id: 1, active: true }] });
        await expect(settings('grace')).resolves.toMatchObject({ sources: [{ id: 1, active: true }] });
        await expect(changes('grace')).resolves.toMatchObject([{ operation: 'source.add', before: null }]);
        await expect(changes('ada')).resolves.toMatchObject([
            { operation: 'source.turn_on', subjectId: 1, before: { active: false }, after: { active: true } },
        ]);
    });

    it('is turned down by one and followed by the other', async () => {
        const DB = interrupted(async () => change('POST', 'sources', FEED, { who: 'grace' }));

        await expect(
            change('POST', 'sources', { ...FEED, inactiveReason: 'Dull' }, { through: DB }),
        ).resolves.toMatchObject({
            status: 201,
        });

        await expect(settings('ada')).resolves.toMatchObject({ sources: [{ active: false, inactiveReason: 'Dull' }] });
        await expect(settings('grace')).resolves.toMatchObject({ sources: [{ active: true, inactiveReason: null }] });
    });
});

describe('a source followed with its button', () => {
    it('is refused when the last to follow it stops at that moment', async () => {
        await orm(env.DB).insert(schema.source).values(FEED);
        await addFollows('grace', { sourceId: 1 });
        const { name, kind } = FEED;
        const DB = interrupted(async () =>
            change('DELETE', 'sources/following', { name, section: null, kind }, { who: 'grace' }),
        );

        await expect(
            change('PUT', 'sources/following', { name, section: null, kind }, { through: DB }),
        ).resolves.toMatchObject({
            status: 404,
        });

        await expect(settings('ada')).resolves.toMatchObject({ sources: [] });
    });
});

describe('two changes to one source at once', () => {
    beforeEach(async () => {
        await orm(env.DB).insert(schema.source).values(FEED);
        await addFollows('ada', { sourceId: 1 });
        await addFollows('grace', { sourceId: 1 });
    });

    it('both hold when one gives it a priority and the other turns it off', async () => {
        const DB = interrupted(async () => change('PUT', 'sources/1/inactive', { reason: 'Dull' }));

        const given = await change('PUT', 'sources/1/priority', { priority: 'favorite' }, { through: DB });

        const both = { active: false, inactiveReason: 'Dull', priority: 'favorite' };
        expect(given).toMatchObject({ status: 200, answer: both });
        await expect(settings()).resolves.toMatchObject({ sources: [both] });
        await expect(changes()).resolves.toMatchObject([
            { operation: 'source.turn_off', before: { active: true }, after: { active: false, priority: 'normal' } },
            { operation: 'source.set_priority', before: { active: false, priority: 'normal' }, after: both },
        ]);
    });

    it('are recorded one after the other when two users change what they share', async () => {
        const DB = interrupted(async () =>
            change('PUT', 'sources/1/cadence', { cadence: 'monthly' }, { who: 'grace' }),
        );

        await change('PUT', 'sources/1/cadence', { cadence: 'daily' }, { through: DB });

        await expect(changes('grace')).resolves.toMatchObject([
            { before: { cadence: 'weekly' }, after: { cadence: 'monthly' } },
        ]);
        await expect(changes('ada')).resolves.toMatchObject([
            { before: { cadence: 'monthly' }, after: { cadence: 'daily' } },
        ]);
        await expect(settings('grace')).resolves.toMatchObject({ sources: [{ cadence: 'daily' }] });
    });
});

describe.each([
    { list: 'likes', one: 'like' },
    { list: 'dislikes', one: 'dislike' },
] as const)('two changes to the $list at once', ({ list, one }) => {
    it('store the same one once, and refuse the second as one that has that name', async () => {
        const DB = interrupted(async () => change('POST', list, CANALS));

        await expect(change('POST', list, CANALS, { through: DB })).resolves.toStrictEqual({
            status: 409,
            answer: { errorMessage: `Another ${one} has that name` },
        });

        await expect(settings()).resolves.toMatchObject({ [list]: [CANALS] });
        await expect(changes()).resolves.toHaveLength(1);
    });

    it('store a dozen added together, each in a place of its own and answered as itself', async () => {
        const names = Array.from({ length: 12 }, (_, index) => `Number ${String(index)}`);

        const added = await Promise.all(names.map(async (name) => change('POST', list, { ...CANALS, name })));

        expect(added.map(({ status }) => status)).toStrictEqual(names.map(() => 201));
        expect(added).toMatchObject(names.map((name) => ({ answer: { name } })));
        const table = { likes: schema.userLike, dislikes: schema.userDislike }[list];
        const rows = await orm(env.DB).select({ position: table.position }).from(table).orderBy(table.position).all();
        expect(rows).toStrictEqual(names.map((_, position) => ({ position })));
        const kept = (await settings())[list];
        const recorded = await changes();
        expect(recorded.map(({ subjectId }) => subjectId)).toStrictEqual(kept.map(({ id }) => id));
        expect(recorded).toMatchObject(kept.map(({ name }) => ({ after: { name } })));
    });

    it('refuse to edit one that was just removed, and record no edit', async () => {
        await change('POST', list, CANALS);
        const DB = interrupted(async () => change('DELETE', `${list}/1`, {}));

        await expect(
            change('PATCH', `${list}/1`, { description: 'Old ones.' }, { through: DB }),
        ).resolves.toMatchObject({
            status: 404,
        });

        const operations = (await changes()).map(({ operation }) => operation);
        expect(operations).toStrictEqual([`${one}.add`, `${one}.remove`]);
    });

    it('never give a new one the id of one that was removed', async () => {
        await change('POST', list, CANALS);
        await change('DELETE', `${list}/1`, {});

        await expect(change('POST', list, CANALS)).resolves.toMatchObject({ answer: { id: 2 } });
    });

    it("leave another user's alone", async () => {
        const DB = interrupted(async () => change('POST', list, CANALS, { who: 'grace' }));

        await expect(change('POST', list, CANALS, { through: DB })).resolves.toMatchObject({ status: 201 });

        await expect(settings('ada')).resolves.toMatchObject({ [list]: [{ id: 2, ...CANALS }] });
        await expect(settings('grace')).resolves.toMatchObject({ [list]: [{ id: 1, ...CANALS }] });
    });
});

describe('two changes to the text about a user at once', () => {
    it('are recorded one after the other', async () => {
        await change('PUT', 'about', { about: 'A' });
        const DB = interrupted(async () => change('PUT', 'about', { about: 'B' }));

        await change('PUT', 'about', { about: 'C' }, { through: DB });

        await expect(settings()).resolves.toMatchObject({ about: 'C' });
        const steps = (await changes()).map(({ before, after }) => [before, after]);
        expect(steps).toStrictEqual([
            [null, { about: 'A' }],
            [{ about: 'A' }, { about: 'B' }],
            [{ about: 'B' }, { about: 'C' }],
        ]);
    });
});

describe(changeSettings, () => {
    const ADA = { username: 'ada', via: 'session' } as const;
    const ABOUT: Change = { operation: 'about.set', subject: 'about', subjectId: null, before: null, after: {} };

    it('gives up when other changes keep coming', async () => {
        let asked = 0;
        const DB = interrupted(
            async () =>
                orm(env.DB)
                    .insert(schema.settingsChange)
                    .values({ username: 'ada', via: 'restore', operation: 'settings.restore', subject: 'settings' }),
            Infinity,
        );

        await expect(
            changeSettings(orm(DB), ADA, () => {
                asked += 1;
                return { changes: [ABOUT], statements: [], answer: null };
            }),
        ).rejects.toThrow(Refused);

        expect(asked).toBe(20);
        await expect(changes()).resolves.toMatchObject(Array.from({ length: 20 }, () => ({ via: 'restore' })));
    });

    it('stores nothing when a statement fails, and does not try again', async () => {
        let asked = 0;

        await expect(
            changeSettings(orm(env.DB), ADA, (_, write) => {
                asked += 1;
                return {
                    changes: [ABOUT],
                    statements: [write.insert(schema.aboutUser).values({ username: 'ada', body: ' ' })],
                    answer: null,
                };
            }),
        ).rejects.toThrow('CHECK constraint failed');

        expect(asked).toBe(1);
        await expect(changes()).resolves.toStrictEqual([]);
    });

    it('refuses to change what it would not record', async () => {
        await expect(
            changeSettings(orm(env.DB), ADA, (_, write): Decided<null> => ({
                changes: [],
                statements: [write.insert(schema.aboutUser).values({ username: 'ada', body: 'A' })],
                answer: null,
            })),
        ).rejects.toThrow('record nothing');

        await expect(settings()).resolves.toMatchObject({ about: null });
    });
});
