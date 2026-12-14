import * as valibot from 'valibot';
import { describe, expect, it } from 'vitest';
import example from '../../preferences.example.json';
import {
    FEEDS_FILE,
    type FeedsFile,
    PREFERENCES_FILE,
    type PreferencesFile,
    seedStatements,
} from '../../src/seed/preferences';
import { rows, run } from './run';

const FEEDS: FeedsFile = [
    { name: 'Example Magazine', url: 'https://example.com/feed', kind: 'read', cadence: 'monthly' },
    { name: 'Example Comic', url: 'https://comic.example/rss', kind: 'read', cadence: 'weekly' },
    { name: 'Example Podcast', url: 'https://example.com/podcast.xml', kind: 'listen', cadence: 'weekly' },
];

const PREFERENCES: PreferencesFile = valibot.parse(PREFERENCES_FILE, {
    note: 'First preferences',
    sourceStances: [{ source: 'Example Comic', stance: 'exempt', note: "Always show; it's never fluff." }],
    interests: [
        { name: 'Progress', description: 'Things that got better.', strength: 'priority' },
        { name: 'Example place', description: 'Anything substantial.', strength: 'boost', endsOn: '2027-06-30' },
        {
            name: 'Example game',
            description: 'Thoughtful analysis only.',
            strength: 'boost',
            pageCap: 1,
            fedBy: 'both',
            wants: 'briefing',
            note: 'Will get old quickly.',
        },
    ],
    exclusions: [{ name: 'Sports', description: 'Scores, teams, leagues, athletes.' }],
    styleRules: ['Prefer reported pieces over personal ones.', 'No single topic should dominate.'],
    examples: [{ title: 'The best road ever built', verdict: 'liked', note: 'The model progress piece.' }],
});

describe('seeding', () => {
    it('loads the sources with their stances', async () => {
        await run(seedStatements(FEEDS, PREFERENCES));

        await expect(
            rows('SELECT name, feed_url, kind, cadence, stance, stance_note, active FROM source ORDER BY id'),
        ).resolves.toStrictEqual([
            {
                name: 'Example Magazine',
                feed_url: 'https://example.com/feed',
                kind: 'read',
                cadence: 'monthly',
                stance: 'normal',
                stance_note: null,
                active: 1,
            },
            {
                name: 'Example Comic',
                feed_url: 'https://comic.example/rss',
                kind: 'read',
                cadence: 'weekly',
                stance: 'exempt',
                stance_note: "Always show; it's never fluff.",
                active: 1,
            },
            {
                name: 'Example Podcast',
                feed_url: 'https://example.com/podcast.xml',
                kind: 'listen',
                cadence: 'weekly',
                stance: 'normal',
                stance_note: null,
                active: 1,
            },
        ]);
    });

    it('loads the preferences in the file order, with the defaults filled in', async () => {
        await run(seedStatements(FEEDS, PREFERENCES));

        await expect(
            rows(
                'SELECT name, strength, position, ends_on, page_cap, fed_by, wants, note FROM interest ORDER BY position',
            ),
        ).resolves.toStrictEqual([
            {
                name: 'Progress',
                strength: 'priority',
                position: 0,
                ends_on: null,
                page_cap: null,
                fed_by: 'feeds',
                wants: 'trickle',
                note: null,
            },
            {
                name: 'Example place',
                strength: 'boost',
                position: 1,
                ends_on: '2027-06-30',
                page_cap: null,
                fed_by: 'feeds',
                wants: 'trickle',
                note: null,
            },
            {
                name: 'Example game',
                strength: 'boost',
                position: 2,
                ends_on: null,
                page_cap: 1,
                fed_by: 'both',
                wants: 'briefing',
                note: 'Will get old quickly.',
            },
        ]);
        await expect(rows('SELECT name, position FROM exclusion')).resolves.toStrictEqual([
            { name: 'Sports', position: 0 },
        ]);
        await expect(rows('SELECT body FROM style_rule ORDER BY position')).resolves.toStrictEqual([
            { body: 'Prefer reported pieces over personal ones.' },
            { body: 'No single topic should dominate.' },
        ]);
        await expect(rows('SELECT title, verdict, note, item_id FROM example')).resolves.toStrictEqual([
            { title: 'The best road ever built', verdict: 'liked', note: 'The model progress piece.', item_id: null },
        ]);
    });

    it('records a version holding the preferences as they were', async () => {
        await run(seedStatements(FEEDS, PREFERENCES));

        const [version] = await rows<{ id: number; note: string; snapshot: string }>(
            'SELECT id, note, snapshot FROM preferences_version',
        );

        expect(version).toMatchObject({ id: 1, note: 'First preferences' });
        expect(JSON.parse(version?.snapshot ?? '')).toStrictEqual(PREFERENCES);
    });

    it('run again, replaces the preferences, keeps source ids and retires a feed the file dropped', async () => {
        await run(seedStatements(FEEDS, PREFERENCES));

        await run(
            seedStatements(
                [
                    { name: 'Example Monthly', url: 'https://example.com/feed', kind: 'read', cadence: 'monthly' },
                    {
                        name: 'Example Podcast',
                        url: 'https://example.com/podcast.xml',
                        kind: 'listen',
                        cadence: 'daily',
                    },
                ],
                {
                    ...PREFERENCES,
                    note: 'Dropped the comic',
                    sourceStances: [],
                    interests: PREFERENCES.interests.slice(0, 1),
                },
            ),
        );

        await expect(rows('SELECT id, name, cadence, stance, active FROM source ORDER BY id')).resolves.toStrictEqual([
            { id: 1, name: 'Example Monthly', cadence: 'monthly', stance: 'normal', active: 1 },
            { id: 2, name: 'Example Comic', cadence: 'weekly', stance: 'normal', active: 0 },
            { id: 3, name: 'Example Podcast', cadence: 'daily', stance: 'normal', active: 1 },
        ]);
        await expect(rows('SELECT name FROM interest')).resolves.toStrictEqual([{ name: 'Progress' }]);
        await expect(rows('SELECT id, note FROM preferences_version ORDER BY id')).resolves.toStrictEqual([
            { id: 1, note: 'First preferences' },
            { id: 2, note: 'Dropped the comic' },
        ]);
    });

    it('refuses a feed without a cadence', () => {
        expect(() =>
            valibot.parse(FEEDS_FILE, [{ name: 'Example', url: 'https://example.com/feed', kind: 'read' }]),
        ).toThrow('cadence');
    });

    it('gives a stance to every feed of the name', async () => {
        const feeds: FeedsFile = [
            ...FEEDS,
            { name: 'Example Comic', url: 'https://comic.example/extras', kind: 'read', cadence: 'weekly' },
        ];

        await run(seedStatements(feeds, PREFERENCES));

        await expect(rows("SELECT feed_url FROM source WHERE stance = 'exempt' ORDER BY id")).resolves.toStrictEqual([
            { feed_url: 'https://comic.example/rss' },
            { feed_url: 'https://comic.example/extras' },
        ]);
    });

    it('refuses a stance for a source the feeds file lacks', () => {
        const preferences = { ...PREFERENCES, sourceStances: [{ source: 'Nobody', stance: 'favourite' as const }] };

        expect(() => seedStatements(FEEDS, preferences)).toThrow('Nobody');
    });

    it('loads a feed with a reason inactive, and collects it again once the reason is gone', async () => {
        const turnedDown = {
            name: 'Example Digest',
            url: 'https://digest.example/feed',
            kind: 'read',
            cadence: 'daily',
        } as const;
        await run(
            seedStatements([...FEEDS, { ...turnedDown, inactive: 'Shorter versions of the magazine.' }], PREFERENCES),
        );

        const digest = "SELECT active, inactive_reason FROM source WHERE name = 'Example Digest'";
        await expect(rows(digest)).resolves.toStrictEqual([
            { active: 0, inactive_reason: 'Shorter versions of the magazine.' },
        ]);

        await run(seedStatements([...FEEDS, turnedDown], PREFERENCES));

        await expect(rows(digest)).resolves.toStrictEqual([{ active: 1, inactive_reason: null }]);
    });

    it('turns an active feed off, with the reason, when the file gives it one', async () => {
        await run(seedStatements(FEEDS, PREFERENCES));
        const quiet = FEEDS.map((feed, index) => (index === 0 ? { ...feed, inactive: 'Went quiet.' } : feed));

        await run(seedStatements(quiet, PREFERENCES));

        await expect(rows('SELECT active, inactive_reason FROM source WHERE id = 1')).resolves.toStrictEqual([
            { active: 0, inactive_reason: 'Went quiet.' },
        ]);
    });

    it("sets a podcast's Apple Podcasts id, and keeps one the file does not give, as a run found it", async () => {
        const podcast = "SELECT apple_podcasts_id FROM source WHERE name = 'Example Podcast'";
        const withId = FEEDS.map((feed) => (feed.kind === 'listen' ? { ...feed, apple: 394_775_318 } : feed));
        await run(seedStatements(withId, PREFERENCES));

        await expect(rows(podcast)).resolves.toStrictEqual([{ apple_podcasts_id: 394_775_318 }]);

        await run(seedStatements(FEEDS, PREFERENCES));

        await expect(rows(podcast)).resolves.toStrictEqual([{ apple_podcasts_id: 394_775_318 }]);

        const asArticles = FEEDS.map((feed) => (feed.kind === 'listen' ? { ...feed, kind: 'read' as const } : feed));
        await run(seedStatements(asArticles, PREFERENCES));

        await expect(rows(podcast)).resolves.toStrictEqual([{ apple_podcasts_id: null }]);
    });

    it('refuses a feed listed twice', () => {
        const feeds: FeedsFile = [
            ...FEEDS,
            { name: 'Another Name', url: 'https://example.com/feed', kind: 'read', cadence: 'weekly' },
        ];

        expect(() => seedStatements(feeds, PREFERENCES)).toThrow('twice');
    });

    it('accepts the example file the repo shows the format with', () => {
        expect(valibot.is(PREFERENCES_FILE, example)).toBe(true);
    });
});
