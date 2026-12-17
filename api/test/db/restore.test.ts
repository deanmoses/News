import type { Day, Settings, Source } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import example from '../../settings.example.json';
import { orm, schema } from '../../src/db';
import { setAbout } from '../../src/settings/about';
import { readChanges } from '../../src/settings/changes';
import { readSettings } from '../../src/settings/read';
import { BACKUP, restoreStatements } from '../../src/settings/restore';
import { interrupted } from '../collide';
import { addFollows, addUser } from '../helpers';
import { rows, run } from './run';

const SOURCE = {
    section: null,
    cadence: 'weekly',
    active: true,
    inactiveReason: null,
    priority: 'normal',
    applePodcastsId: null,
    description: null,
} as const;

/** A source as an older backup has it, its priority called its stance. */
function stanced(
    { priority, ...source }: Source,
    stance: string = priority,
): Omit<Source, 'priority'> & { stance: string } {
    return { ...source, stance };
}

const SAVED: Settings = {
    sources: [
        { ...SOURCE, id: 1, name: 'Example Magazine', feedUrl: 'https://example.com/feed', kind: 'read' },
        {
            ...SOURCE,
            id: 2,
            name: 'Example Comic',
            feedUrl: 'https://comic.example/rss',
            kind: 'read',
            priority: 'always shown',
        },
        {
            ...SOURCE,
            id: 3,
            name: 'Example Podcast',
            feedUrl: 'https://example.com/podcast.xml',
            kind: 'listen',
            applePodcastsId: 1_000_000_001,
            description: 'Two people on one book',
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
    about: 'Reads slowly. "Less" is the user\'s word for enough.',
    likes: [
        {
            id: 7,
            name: 'Progress',
            description: 'Things that got better.',
            endsOn: null,
            note: null,
            kinds: null,
        },
        {
            id: 3,
            name: 'Example game',
            description: 'Thoughtful analysis only.',
            endsOn: '2027-06-30' as Day,
            note: 'Will get old quickly.',
            kinds: ['watch'],
        },
    ],
    dislikes: [{ id: 2, name: 'Sports', description: 'Scores, teams, leagues, athletes.', kinds: ['read', 'watch'] }],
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
            { username: 'ada', via: 'restore', operation: 'settings.restore', subject: 'settings' },
        ]);
        await expect(rows('SELECT id FROM preferences_version')).resolves.toStrictEqual([]);
    });

    it('run on a database with settings, leaves each feed as it is and unfollows one the file lacks', async () => {
        const database = orm(env.DB);
        await database.insert(schema.source).values([
            { id: 10, name: 'Old name', feedUrl: 'https://example.com/feed', kind: 'watch' },
            { id: 11, name: 'Added since', feedUrl: 'https://since.example/feed', kind: 'read' },
        ]);
        const favorite = { priority: 'favorite' } as const;
        await addFollows('ada', { sourceId: 10, ...favorite }, { sourceId: 11, ...favorite });
        await addFollows('grace', { sourceId: 11, ...favorite });
        await database.insert(schema.userLike).values({ username: 'ada', name: 'Gone', description: 'x', position: 0 });

        await run(restoreStatements('ada', SAVED));

        const { sources, likes } = await readSettings(database, 'ada');
        expect(sources.slice(0, 2)).toStrictEqual([
            { ...SAVED.sources[0], id: 10, name: 'Old name', kind: 'watch' },
            {
                ...SOURCE,
                id: 11,
                name: 'Added since',
                feedUrl: 'https://since.example/feed',
                kind: 'read',
                active: false,
            },
        ]);
        expect(likes).toStrictEqual(SAVED.likes);
        // What another user follows is not this restore's to change.
        const { sources: graces } = await readSettings(database, 'grace');
        expect(graces.filter(({ active }) => active)).toMatchObject([{ id: 11, priority: 'favorite' }]);
    });

    it('follows a feed that has moved since to where it is now', async () => {
        await run(restoreStatements('ada', SAVED));
        const moved = 'https://moved.example/feed';
        await run([
            `UPDATE source SET feed_url = '${moved}' WHERE id = 1`,
            `INSERT INTO settings_change (username, via, operation, subject, subject_id, before, after)
             VALUES ('ada', 'session', 'source.move', 'source', 1, '{"feedUrl":"https://example.com/feed"}', '{}')`,
            'DELETE FROM follow',
        ]);

        await run(restoreStatements('ada', SAVED));

        const { sources } = await readSettings(orm(env.DB), 'ada');
        expect(sources).toStrictEqual([{ ...SAVED.sources[0], feedUrl: moved }, ...SAVED.sources.slice(1)]);
    });

    it('from an older file, undoes nothing anyone has corrected of a feed since', async () => {
        await run(restoreStatements('ada', SAVED));
        await run([
            "UPDATE source SET name = 'Magazine', cadence = 'daily' WHERE id = 1",
            'UPDATE source SET apple_podcasts_id = 1000000002 WHERE id = 3',
        ]);
        const feeds = await rows('SELECT * FROM source');

        await run(restoreStatements('ada', SAVED));

        await expect(rows('SELECT * FROM source')).resolves.toStrictEqual(feeds);
    });

    it('keeps when the user began to follow a feed, and forgets one the file says nothing of', async () => {
        await run(restoreStatements('ada', SAVED));
        await run([
            "UPDATE follow SET created_at = '2001-06-15T12:00:00.000Z' WHERE source_id = 1",
            `INSERT INTO source (name, feed_url, kind) VALUES ('Added since', 'https://since.example/feed', 'read')`,
            "INSERT INTO follow (username, source_id, active) SELECT 'ada', id, 1 FROM source WHERE name = 'Added since'",
        ]);

        await run(restoreStatements('ada', SAVED));

        const follows = await rows<{ id: number; at: string }>(
            'SELECT source_id AS id, created_at AS at FROM follow ORDER BY source_id',
        );
        expect(follows.map(({ id }) => id)).toStrictEqual([1, 2, 3, 4]);
        expect(follows[0]?.at).toBe('2001-06-15T12:00:00.000Z');
    });

    it("is in the user's record of changes and nobody else's, and an old one that names nobody is in none", async () => {
        await addUser('grace');
        await run([
            "INSERT INTO settings_change (via, operation, subject) VALUES ('restore', 'settings.restore', 'settings')",
            ...restoreStatements('ada', SAVED),
        ]);

        const adas = await readChanges(orm(env.DB), 'ada', null);
        const graces = await readChanges(orm(env.DB), 'grace', null);

        expect(adas.changes).toMatchObject([{ id: 2, username: 'ada', operation: 'settings.restore' }]);
        expect(graces.changes).toStrictEqual([]);
    });

    it('makes a change that was being decided as it ran start again, from what it restored', async () => {
        const DB = interrupted(async () => run(restoreStatements('ada', SAVED)));

        await setAbout(orm(DB), { username: 'ada', via: 'session' }, 'Reads fast.');

        await expect(rows('SELECT operation, before FROM settings_change ORDER BY id')).resolves.toStrictEqual([
            { operation: 'settings.restore', before: null },
            { operation: 'about.set', before: JSON.stringify({ about: SAVED.about }) },
        ]);
    });

    it("leaves another user's preferences alone, and gives a row whose id one of theirs has another", async () => {
        await run(restoreStatements('ada', SAVED));
        const before = await readSettings(orm(env.DB), 'ada');
        await addUser('grace');

        await run(restoreStatements('grace', { ...SAVED, about: null }));

        await expect(readSettings(orm(env.DB), 'ada')).resolves.toStrictEqual(before);
        const graces = await readSettings(orm(env.DB), 'grace');
        expect(graces.about).toBeNull();
        expect(graces.likes.map(({ name }) => name)).toStrictEqual(SAVED.likes.map(({ name }) => name));
        expect(graces.likes.map(({ id }) => id)).toStrictEqual([8, 9]);
    });

    it('takes a file from before there was a text about the user', () => {
        const older = Object.fromEntries(Object.entries(example).filter(([key]) => key !== 'about'));

        expect(valibot.parse(BACKUP, older).about).toBeNull();
    });

    it("takes a file from when there were style rules, examples and notes on a source's priority, and leaves them out", () => {
        const older = {
            ...SAVED,
            sources: SAVED.sources.map((source) => ({ ...stanced(source), stanceNote: null })),
            likes: SAVED.likes.map((row) => ({ ...row, strength: 'boost', itemCap: null })),
            styleRules: [{ id: 1, body: 'Calm.' }],
            examples: [],
        };

        expect(valibot.parse(BACKUP, older)).toStrictEqual(SAVED);
    });

    it('takes a file from when the priority of a source was called its stance', () => {
        const older = { ...SAVED, sources: SAVED.sources.map((source) => stanced(source)) };

        expect(valibot.parse(BACKUP, older)).toStrictEqual(SAVED);
    });

    it('takes a file from before a source was described', () => {
        const older = { ...SAVED, sources: SAVED.sources.map(({ description: _, ...source }) => source) };

        expect(valibot.parse(BACKUP, older).sources.map(({ description }) => description)).toStrictEqual([
            null,
            null,
            null,
            null,
        ]);
    });

    it('takes a file from when likes were called interests, and the priorities had other words', () => {
        const { likes, dislikes, ...rest } = SAVED;
        const words = ['favourite', 'exempt'];
        const older = {
            ...rest,
            sources: SAVED.sources.map((source, index) => stanced(source, words[index])),
            interests: likes.map((row) => ({ ...row, fedBy: 'both', wants: 'briefing' })),
            exclusions: dislikes,
        };

        expect(valibot.parse(BACKUP, older)).toStrictEqual({
            ...SAVED,
            sources: SAVED.sources.map((source) => (source.id === 1 ? { ...source, priority: 'favorite' } : source)),
        });
    });

    it('refuses a file that lists a feed twice', () => {
        const twice = SAVED.sources.slice(0, 1).flatMap((source) => [source, { ...source, id: 9 }]);

        expect(() => restoreStatements('ada', { ...SAVED, sources: twice })).toThrow('a feed twice');
    });

    it('loads the example file', async () => {
        const settings = valibot.parse(BACKUP, example);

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

        expect(valibot.safeParse(BACKUP, settings).success).toBe(false);
    });
});
