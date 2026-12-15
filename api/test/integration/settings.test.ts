import { SETTINGS, type Settings } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { call, callAsReader } from '../helpers';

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
                    stance: 'exempt',
                    stanceNote: 'Never fluff.',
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
                    active: false,
                    inactiveReason: 'Shorter versions of the magazine.',
                },
            ]);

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
        await database.insert(schema.interest).values([
            {
                name: 'Example place',
                description: 'Ahead of a trip.',
                strength: 'boost',
                position: 1,
                endsOn: '2027-06-30',
            },
            { name: 'Progress', description: 'Things that got better.', strength: 'priority', position: 0 },
        ]);
        await database
            .insert(schema.exclusion)
            .values({ name: 'Sports', description: 'Scores and teams.', position: 0 });
        await database.insert(schema.styleRule).values([
            { body: 'No single topic should dominate.', position: 1 },
            { body: 'Prefer reported pieces.', position: 0 },
        ]);
        await database
            .insert(schema.example)
            .values({ title: 'The best road ever built', verdict: 'liked', note: 'The model piece.', position: 0 });

        const settings = await read();

        expect(settings.interests).toStrictEqual([
            {
                id: 2,
                name: 'Progress',
                description: 'Things that got better.',
                strength: 'priority',
                endsOn: null,
                pageCap: null,
                fedBy: 'feeds',
                wants: 'trickle',
                note: null,
            },
            {
                id: 1,
                name: 'Example place',
                description: 'Ahead of a trip.',
                strength: 'boost',
                endsOn: '2027-06-30',
                pageCap: null,
                fedBy: 'feeds',
                wants: 'trickle',
                note: null,
            },
        ]);
        expect(settings.exclusions).toStrictEqual([{ id: 1, name: 'Sports', description: 'Scores and teams.' }]);
        expect(settings.styleRules).toStrictEqual([
            { id: 2, body: 'Prefer reported pieces.' },
            { id: 1, body: 'No single topic should dominate.' },
        ]);
        expect(settings.examples).toStrictEqual([
            { id: 1, title: 'The best road ever built', verdict: 'liked', note: 'The model piece.', itemId: null },
        ]);
    });
});
