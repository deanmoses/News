import { SETTINGS, type Settings } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { describe, expect, it } from 'vitest';
import example from '../../settings.example.json';
import { orm, schema } from '../../src/db';
import { readSettings } from '../../src/settings/read';
import { restoreStatements } from '../../src/settings/restore';
import { rows, run } from './run';

const SOURCE = {
    cadence: 'weekly',
    active: true,
    inactiveReason: null,
    stance: 'normal',
    stanceNote: null,
    applePodcastsId: null,
} as const;

const SAVED: Settings = {
    sources: [
        { ...SOURCE, id: 1, name: 'Example Magazine', feedUrl: 'https://example.com/feed', kind: 'read' },
        {
            ...SOURCE,
            id: 2,
            name: 'Example Comic',
            feedUrl: 'https://comic.example/rss',
            kind: 'read',
            stance: 'exempt',
            stanceNote: "Always show; it's never fluff.",
        },
        {
            ...SOURCE,
            id: 3,
            name: 'Example Podcast',
            feedUrl: 'https://example.com/podcast.xml',
            kind: 'listen',
            applePodcastsId: 1_000_000_001,
        },
        {
            ...SOURCE,
            id: 4,
            name: 'Example Digest',
            feedUrl: 'https://digest.example/feed',
            kind: 'read',
            active: false,
            inactiveReason: 'Shorter versions of the magazine.',
        },
    ],
    interests: [
        {
            id: 7,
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
            id: 3,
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
    exclusions: [{ id: 2, name: 'Sports', description: 'Scores, teams, leagues, athletes.' }],
    styleRules: [
        { id: 5, body: 'Prefer reported pieces over personal ones.' },
        { id: 4, body: 'No single topic should dominate.' },
    ],
    examples: [
        { id: 1, title: 'The best road ever built', verdict: 'liked', note: 'The model progress piece.', itemId: null },
    ],
};

describe('restoring the settings', () => {
    it('makes an empty database hold what the file holds, ids and order included', async () => {
        await run(restoreStatements(SAVED));

        await expect(readSettings(orm(env.DB))).resolves.toStrictEqual(SAVED);
    });

    it('records a version holding what the scorer is told', async () => {
        await run(restoreStatements(SAVED));

        const [version] = await rows<{ note: string; snapshot: string }>(
            'SELECT note, snapshot FROM preferences_version',
        );

        expect(version?.note).toBe('Restored from a backup');
        expect(JSON.parse(version?.snapshot ?? '')).toMatchObject({
            sourceStances: [{ source: 'Example Comic', stance: 'exempt', note: "Always show; it's never fluff." }],
            interests: [{ name: 'Progress' }, { name: 'Example game', endsOn: '2027-06-30', pageCap: 1 }],
            styleRules: ['Prefer reported pieces over personal ones.', 'No single topic should dominate.'],
        });
    });

    it('run on a database with settings, keeps each source its id and turns off one the file lacks', async () => {
        const database = orm(env.DB);
        await database.insert(schema.source).values([
            { id: 10, name: 'Old name', feedUrl: 'https://example.com/feed', kind: 'watch', stance: 'favourite' },
            { id: 11, name: 'Added since', feedUrl: 'https://since.example/feed', kind: 'read', stance: 'favourite' },
        ]);
        await database
            .insert(schema.interest)
            .values({ name: 'Gone', description: 'x', strength: 'boost', position: 0 });

        await run(restoreStatements(SAVED));

        const { sources, interests } = await readSettings(database);
        expect(sources.slice(0, 2)).toStrictEqual([
            { ...SAVED.sources[0], id: 10 },
            {
                ...SOURCE,
                id: 11,
                name: 'Added since',
                feedUrl: 'https://since.example/feed',
                kind: 'read',
                active: false,
            },
        ]);
        expect(interests).toStrictEqual(SAVED.interests);
    });

    it('keeps the item an example is only when the database holds that item', async () => {
        const database = orm(env.DB);
        await database
            .insert(schema.source)
            .values({ id: 1, name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read' });
        await database.insert(schema.item).values({
            id: '0123456789',
            sourceId: 1,
            title: 'A',
            link: 'https://paper.example/a',
            publishedOn: '2026-12-01',
        });
        const examples = [
            { id: 1, title: 'Held', verdict: 'liked', note: null, itemId: '0123456789' },
            { id: 2, title: 'Gone', verdict: 'disliked', note: null, itemId: 'abcdef0123' },
        ] as const;

        await run(restoreStatements({ ...SAVED, examples: [...examples] }));

        await expect(rows('SELECT title, item_id FROM example ORDER BY position')).resolves.toStrictEqual([
            { title: 'Held', item_id: '0123456789' },
            { title: 'Gone', item_id: null },
        ]);
    });

    it('refuses a file that lists a feed twice, or gives one name two stances', () => {
        const twice = SAVED.sources.slice(0, 1).flatMap((source) => [source, { ...source, id: 9 }]);
        const torn = SAVED.sources.slice(0, 2).map((source) => ({ ...source, name: 'Example Comic' }));

        expect(() => restoreStatements({ ...SAVED, sources: twice })).toThrow('a feed twice');
        expect(() => restoreStatements({ ...SAVED, sources: torn })).toThrow('different stances');
    });

    it('loads the example file', async () => {
        const settings = valibot.parse(SETTINGS, example);

        await run(restoreStatements(settings));

        await expect(readSettings(orm(env.DB))).resolves.toStrictEqual(settings);
    });
});

describe('a settings file', () => {
    it.for([
        { name: 'a reason on an active source', change: { inactiveReason: 'Why.' } },
        { name: 'a note on a normal stance', change: { stanceNote: 'Why.' } },
        { name: 'an Apple Podcasts id on what is not a podcast', change: { applePodcastsId: 5 } },
        { name: 'an address that is not on the web', change: { feedUrl: 'ftp://example.com/feed' } },
    ])('is refused with $name', ({ change }) => {
        const settings = { ...SAVED, sources: [{ ...SAVED.sources[0], ...change }] };

        expect(valibot.safeParse(SETTINGS, settings).success).toBe(false);
    });
});
