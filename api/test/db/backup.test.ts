import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { describe, expect, it } from 'vitest';
import { orm } from '../../src/db';
import { backUpSettings, exportSettings } from '../../src/pipeline/backup';
import { type FeedsFile, PREFERENCES_FILE, type PreferencesFile, seedStatements } from '../../src/seed/preferences';
import { rows, run } from './run';

const FEEDS: FeedsFile = [
    { name: 'Example Magazine', url: 'https://example.com/feed', kind: 'read', cadence: 'monthly' },
    { name: 'Example Comic', url: 'https://comic.example/rss', kind: 'read', cadence: 'weekly' },
    { name: 'Example Comic', url: 'https://comic.example/extras', kind: 'read', cadence: 'weekly' },
    {
        name: 'Example Podcast',
        url: 'https://example.com/podcast.xml',
        kind: 'listen',
        cadence: 'weekly',
        apple: 1_000_000_001,
    },
    {
        name: 'Example Digest',
        url: 'https://digest.example/feed',
        kind: 'read',
        cadence: 'daily',
        inactive: 'Shorter versions of the magazine.',
    },
];

const PREFERENCES: PreferencesFile = valibot.parse(PREFERENCES_FILE, {
    note: 'First preferences',
    sourceStances: [{ source: 'Example Comic', stance: 'exempt', note: "Always show; it's never fluff." }],
    interests: [
        { name: 'Progress', description: 'Things that got better.', strength: 'priority' },
        {
            name: 'Example game',
            description: 'Thoughtful analysis only.',
            strength: 'boost',
            endsOn: '2027-06-30',
            pageCap: 1,
            fedBy: 'both',
            wants: 'briefing',
            note: 'Will get old quickly.',
        },
    ],
    exclusions: [{ name: 'Sports', description: 'Scores, teams, leagues, athletes.' }],
    styleRules: ['Prefer reported pieces over personal ones.', 'No single topic should dominate.'],
    examples: [
        { title: 'The best road ever built', verdict: 'liked', note: 'The model progress piece.' },
        { title: 'A listicle', verdict: 'disliked' },
    ],
});

const NOW = new Date('2026-12-14T13:00:00.000Z');

/** The text of an object in the bucket, or undefined when there is none. */
async function stored(key: string): Promise<string | undefined> {
    return (await env.BACKUP.get(key))?.text();
}

async function keys(): Promise<string[]> {
    return (await env.BACKUP.list()).objects.map((object) => object.key).toSorted();
}

describe('the settings backup', () => {
    it('exports what the seed loaded, in the files the seed loads', async () => {
        await run(seedStatements(FEEDS, PREFERENCES));

        await expect(exportSettings(orm(env.DB))).resolves.toStrictEqual({ feeds: FEEDS, preferences: PREFERENCES });
    });

    it('leaves out a source retired without a reason, which seeding again retires anyway', async () => {
        await run(seedStatements(FEEDS, PREFERENCES));
        await run(seedStatements(FEEDS.slice(1), { ...PREFERENCES, note: 'Dropped the magazine' }));

        const settings = await exportSettings(orm(env.DB));

        expect(settings?.feeds).toStrictEqual(FEEDS.slice(1));
        expect(settings?.preferences.note).toBe('Dropped the magazine');
    });

    it('writes nothing before preferences are loaded', async () => {
        await expect(backUpSettings(env, NOW)).resolves.toStrictEqual({ settingsBackedUp: null });
        await expect(keys()).resolves.toStrictEqual([]);
    });

    it('writes the latest copy and a history entry, and the copy seeds the same rows', async () => {
        await run(seedStatements(FEEDS, PREFERENCES));

        await expect(backUpSettings(env, NOW)).resolves.toStrictEqual({ settingsBackedUp: NOW.toISOString() });

        await expect(keys()).resolves.toStrictEqual([
            'history/2026-12-14T13:00:00.000Z/feeds.json',
            'history/2026-12-14T13:00:00.000Z/preferences.json',
            'latest/feeds.json',
            'latest/preferences.json',
        ]);
        const feeds = JSON.parse((await stored('latest/feeds.json')) ?? '') as FeedsFile;
        const preferences = JSON.parse((await stored('latest/preferences.json')) ?? '') as PreferencesFile;
        const before = await rows(
            'SELECT name, feed_url, cadence, stance, stance_note, active FROM source ORDER BY id',
        );
        await run(seedStatements(feeds, preferences));
        await expect(
            rows('SELECT name, feed_url, cadence, stance, stance_note, active FROM source ORDER BY id'),
        ).resolves.toStrictEqual(before);
    });

    it('writes nothing when nothing has changed, and a new entry when something has', async () => {
        await run(seedStatements(FEEDS, PREFERENCES));
        await backUpSettings(env, NOW);

        const later = new Date('2026-12-15T13:00:00.000Z');
        await expect(backUpSettings(env, later)).resolves.toStrictEqual({ settingsBackedUp: null });

        await run(["UPDATE interest SET description = 'Things that got much better.' WHERE name = 'Progress'"]);
        await expect(backUpSettings(env, later)).resolves.toStrictEqual({ settingsBackedUp: later.toISOString() });

        await expect(keys()).resolves.toHaveLength(6);
        await expect(stored('latest/preferences.json')).resolves.toContain('Things that got much better.');
        await expect(stored('history/2026-12-14T13:00:00.000Z/preferences.json')).resolves.not.toContain('much better');
    });
});
