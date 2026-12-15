import { type Day, SETTINGS, type Settings, SETTINGS_CHANGES, type SettingsChanges } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { addFollows, addUser, call, callAsReader } from '../helpers';

async function read(): Promise<Settings> {
    const response = await callAsReader('/api/settings');
    return valibot.parse(SETTINGS, await response.json());
}

describe('reading the settings', () => {
    it('needs the reader', async () => {
        const response = await call('/api/settings');

        expect(response.status).toBe(401);
    });

    it('is empty lists before anything is set', async () => {
        await expect(read()).resolves.toStrictEqual({
            sources: [],
            about: null,
            interests: [],
            exclusions: [],
            styleRules: [],
            examples: [],
        });
    });

    it('answers every source, the inactive ones with their reasons', async () => {
        await orm(env.DB)
            .insert(schema.source)
            .values([
                {
                    name: 'Example Comic',
                    feedUrl: 'https://comic.example/rss',
                    kind: 'read',
                    cadence: 'daily',
                },
                {
                    name: 'Example Podcast',
                    feedUrl: 'https://example.com/podcast.xml',
                    kind: 'listen',
                    cadence: 'weekly',
                    applePodcastsId: 1_000_000_001,
                },
                {
                    name: 'Example Digest',
                    feedUrl: 'https://digest.example/feed',
                    kind: 'read',
                    cadence: 'weekly',
                },
            ]);
        await addFollows(
            'ada',
            { sourceId: 1, stance: 'exempt', stanceNote: 'Never fluff.' },
            { sourceId: 2 },
            { sourceId: 3, active: false, inactiveReason: 'Shorter versions of the magazine.' },
        );

        const { sources } = await read();

        expect(sources).toStrictEqual([
            {
                id: 1,
                name: 'Example Comic',
                feedUrl: 'https://comic.example/rss',
                kind: 'read',
                cadence: 'daily',
                active: true,
                inactiveReason: null,
                stance: 'exempt',
                stanceNote: 'Never fluff.',
                applePodcastsId: null,
            },
            {
                id: 2,
                name: 'Example Podcast',
                feedUrl: 'https://example.com/podcast.xml',
                kind: 'listen',
                cadence: 'weekly',
                active: true,
                inactiveReason: null,
                stance: 'normal',
                stanceNote: null,
                applePodcastsId: 1_000_000_001,
            },
            {
                id: 3,
                name: 'Example Digest',
                feedUrl: 'https://digest.example/feed',
                kind: 'read',
                cadence: 'weekly',
                active: false,
                inactiveReason: 'Shorter versions of the magazine.',
                stance: 'normal',
                stanceNote: null,
                applePodcastsId: null,
            },
        ]);
    });

    it('answers each list of preferences in its order', async () => {
        const database = orm(env.DB);
        await addUser();
        await database.insert(schema.interest).values([
            {
                username: 'ada',
                name: 'Example place',
                description: 'Ahead of a trip.',
                strength: 'boost',
                position: 1,
                endsOn: '2027-06-30' as Day,
            },
            {
                username: 'ada',
                name: 'Progress',
                description: 'Things that got better.',
                strength: 'priority',
                position: 0,
            },
        ]);
        await database
            .insert(schema.exclusion)
            .values({ username: 'ada', name: 'Sports', description: 'Scores and teams.', position: 0 });
        await database.insert(schema.styleRule).values([
            { username: 'ada', body: 'No single topic should dominate.', position: 1 },
            { username: 'ada', body: 'Prefer reported pieces.', position: 0 },
        ]);
        await database.insert(schema.example).values({
            username: 'ada',
            title: 'The best road ever built',
            verdict: 'liked',
            note: 'The model piece.',
            position: 0,
        });

        const settings = await read();

        expect(settings.interests).toStrictEqual([
            {
                id: 2,
                name: 'Progress',
                description: 'Things that got better.',
                strength: 'priority',
                endsOn: null,
                itemCap: null,
                fedBy: 'feeds',
                wants: 'trickle',
                note: null,
                kinds: null,
            },
            {
                id: 1,
                name: 'Example place',
                description: 'Ahead of a trip.',
                strength: 'boost',
                endsOn: '2027-06-30',
                itemCap: null,
                fedBy: 'feeds',
                wants: 'trickle',
                note: null,
                kinds: null,
            },
        ]);
        expect(settings.exclusions).toStrictEqual([
            { id: 1, name: 'Sports', description: 'Scores and teams.', kinds: null },
        ]);
        expect(settings.styleRules).toStrictEqual([
            { id: 2, body: 'Prefer reported pieces.' },
            { id: 1, body: 'No single topic should dominate.' },
        ]);
        expect(settings.examples).toStrictEqual([
            { id: 1, title: 'The best road ever built', verdict: 'liked', note: 'The model piece.', itemId: null },
        ]);
    });
});

async function changes(query = ''): Promise<SettingsChanges> {
    const response = await callAsReader(`/api/settings/changes${query}`);
    return valibot.parse(SETTINGS_CHANGES, await response.json());
}

describe('the record of changes', () => {
    it('needs the reader', async () => {
        const response = await call('/api/settings/changes');

        expect(response.status).toBe(401);
    });

    it('answers each change with what it changed, the latest first', async () => {
        const database = orm(env.DB);
        await database.insert(schema.user).values({ username: 'ada' });
        await database.insert(schema.settingsChange).values([
            {
                username: 'ada',
                via: 'session',
                operation: 'source.turn_off',
                subject: 'source',
                subjectId: 3,
                before: JSON.stringify({ active: true }),
                after: JSON.stringify({ active: false }),
                why: 'Shorter versions of the magazine.',
            },
            {
                username: 'ada',
                via: 'token',
                tokenName: 'scripts',
                operation: 'style_rule.remove',
                subject: 'style_rule',
            },
        ]);

        const { changes: listed, next } = await changes();

        expect(next).toBeNull();
        expect(listed).toMatchObject([
            { id: 2, reader: 'ada', via: 'token', tokenName: 'scripts', operation: 'style_rule.remove', before: null },
            {
                id: 1,
                reader: 'ada',
                via: 'session',
                tokenName: null,
                operation: 'source.turn_off',
                subject: 'source',
                subjectId: 3,
                before: { active: true },
                after: { active: false },
                why: 'Shorter versions of the magazine.',
            },
        ]);
    });

    it('answers a hundred at a time, and the rest from where the first hundred ended', async () => {
        // One statement, since D1 takes only a hundred bound values in one.
        await env.DB.prepare(
            `WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 101)
             INSERT INTO settings_change (via, operation, subject) SELECT 'restore', 'settings.restore', 'settings' FROM numbers`,
        ).run();

        const first = await changes();
        const rest = await changes(`?before=${String(first.next)}`);

        expect(first.changes).toHaveLength(100);
        expect(first.next).toBe(2);
        expect(rest.changes.map(({ id }) => id)).toStrictEqual([1]);
        expect(rest.next).toBeNull();
    });

    it('refuses a before that is not a place in the list', async () => {
        const response = await callAsReader('/api/settings/changes?before=last');

        expect(response.status).toBe(400);
    });
});
