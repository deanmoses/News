import { type Day, SETTINGS, type Settings } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import example from '../../settings.example.json';
import { orm, schema } from '../../src/db';
import { readSettings } from '../../src/settings/read';
import { restoreStatements } from '../../src/settings/restore';
import { addFollows, addUser } from '../helpers';
import { rows, run } from './run';

const SOURCE = {
    cadence: 'weekly',
    active: true,
    inactiveReason: null,
    stance: 'normal',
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
    about: 'Reads slowly. "Less" is the reader\'s word for enough.',
    interests: [
        {
            id: 7,
            name: 'Progress',
            description: 'Things that got better.',
            endsOn: null,
            fedBy: 'feeds',
            wants: 'trickle',
            note: null,
            kinds: null,
        },
        {
            id: 3,
            name: 'Example game',
            description: 'Thoughtful analysis only.',
            endsOn: '2027-06-30' as Day,
            fedBy: 'both',
            wants: 'briefing',
            note: 'Will get old quickly.',
            kinds: ['watch'],
        },
    ],
    exclusions: [{ id: 2, name: 'Sports', description: 'Scores, teams, leagues, athletes.', kinds: ['read', 'watch'] }],
};

describe('restoring the settings', () => {
    beforeEach(async () => addUser());

    it('makes an empty database hold what the file holds, ids and order included', async () => {
        await run(restoreStatements('ada', SAVED));

        await expect(readSettings(orm(env.DB), 'ada')).resolves.toStrictEqual(SAVED);
    });

    it('is recorded as one change, and writes no version of its own', async () => {
        await run(restoreStatements('ada', SAVED));

        await expect(rows('SELECT username, via, operation, subject FROM settings_change')).resolves.toStrictEqual([
            { username: null, via: 'restore', operation: 'settings.restore', subject: 'settings' },
        ]);
        await expect(rows('SELECT id FROM preferences_version')).resolves.toStrictEqual([]);
    });

    it('run on a database with settings, keeps each source its id and unfollows one the file lacks', async () => {
        const database = orm(env.DB);
        await database.insert(schema.source).values([
            { id: 10, name: 'Old name', feedUrl: 'https://example.com/feed', kind: 'watch' },
            { id: 11, name: 'Added since', feedUrl: 'https://since.example/feed', kind: 'read' },
        ]);
        const favourite = { stance: 'favourite' } as const;
        await addFollows('ada', { sourceId: 10, ...favourite }, { sourceId: 11, ...favourite });
        await addFollows('grace', { sourceId: 11, ...favourite });
        await database.insert(schema.interest).values({ username: 'ada', name: 'Gone', description: 'x', position: 0 });

        await run(restoreStatements('ada', SAVED));

        const { sources, interests } = await readSettings(database, 'ada');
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
        // What another reader follows is not this restore's to change.
        const { sources: graces } = await readSettings(database, 'grace');
        expect(graces.filter(({ active }) => active)).toMatchObject([{ id: 11, stance: 'favourite' }]);
    });

    it("leaves another reader's preferences alone, and gives a row whose id one of theirs has another", async () => {
        await run(restoreStatements('ada', SAVED));
        const before = await readSettings(orm(env.DB), 'ada');
        await addUser('grace');

        await run(restoreStatements('grace', { ...SAVED, about: null }));

        await expect(readSettings(orm(env.DB), 'ada')).resolves.toStrictEqual(before);
        const graces = await readSettings(orm(env.DB), 'grace');
        expect(graces.about).toBeNull();
        expect(graces.interests.map(({ name }) => name)).toStrictEqual(SAVED.interests.map(({ name }) => name));
        expect(graces.interests.map(({ id }) => id)).toStrictEqual([8, 9]);
    });

    it('takes a file from before there was a text about the reader', () => {
        const older = Object.fromEntries(Object.entries(example).filter(([key]) => key !== 'about'));

        expect(valibot.parse(SETTINGS, older).about).toBeNull();
    });

    it('takes a file from when there were style rules, examples and notes on a stance, and leaves them out', () => {
        const older = {
            ...SAVED,
            sources: SAVED.sources.map((source) => ({ ...source, stanceNote: null })),
            interests: SAVED.interests.map((row) => ({ ...row, strength: 'boost', itemCap: null })),
            styleRules: [{ id: 1, body: 'Calm.' }],
            examples: [],
        };

        expect(valibot.parse(SETTINGS, older)).toStrictEqual(SAVED);
    });

    it('refuses a file that lists a feed twice', () => {
        const twice = SAVED.sources.slice(0, 1).flatMap((source) => [source, { ...source, id: 9 }]);

        expect(() => restoreStatements('ada', { ...SAVED, sources: twice })).toThrow('a feed twice');
    });

    it('loads the example file', async () => {
        const settings = valibot.parse(SETTINGS, example);

        await run(restoreStatements('ada', settings));

        await expect(readSettings(orm(env.DB), 'ada')).resolves.toStrictEqual(settings);
    });
});

describe('a settings file', () => {
    it.for([
        { name: 'a reason on an active source', change: { inactiveReason: 'Why.' } },
        { name: 'an Apple Podcasts id on what is not a podcast', change: { applePodcastsId: 5 } },
        { name: 'an address that is not on the web', change: { feedUrl: 'ftp://example.com/feed' } },
    ])('is refused with $name', ({ change }) => {
        const settings = { ...SAVED, sources: [{ ...SAVED.sources[0], ...change }] };

        expect(valibot.safeParse(SETTINGS, settings).success).toBe(false);
    });
});
