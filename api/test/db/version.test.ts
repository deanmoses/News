import { env } from 'cloudflare:workers';
import type { Day } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { scoringVersion } from '../../src/settings/version';
import { addFollows, addUser } from '../helpers';
import { rows, run } from './run';

async function preferences(): Promise<void> {
    const database = orm(env.DB);
    await database.insert(schema.source).values([
        {
            name: 'Paper',
            feedUrl: 'https://paper.example/feed',
            kind: 'read',
        },
        {
            name: 'Paper',
            section: 'Science',
            feedUrl: 'https://paper.example/science',
            kind: 'read',
        },
        { name: 'Gone', feedUrl: 'https://gone.example/feed', kind: 'read' },
    ]);
    const trusted = { priority: 'favorite' } as const;
    await addFollows('ada', { sourceId: 1, ...trusted }, { sourceId: 2, ...trusted }, { sourceId: 3, active: false });
    // A priority another user gave is nothing to ada's scorer.
    await addFollows('grace', { sourceId: 3, priority: 'always shown' });
    await database.insert(schema.userLike).values([
        {
            username: 'ada',
            name: 'Canals',
            description: 'Any canal.',
            position: 1,
            endsOn: '2001-08-01' as Day,
        },
        {
            username: 'ada',
            name: 'Bridges',
            description: 'How they stand.',
            position: 0,
            note: 'Mine alone.',
        },
    ]);
    await database
        .insert(schema.userDislike)
        .values({ username: 'ada', name: 'Sport', description: 'All of it.', position: 0 });
}

async function versions(): Promise<{ id: number; note: string }[]> {
    return rows('SELECT id, note FROM preferences_version ORDER BY id');
}

describe(scoringVersion, () => {
    it('is of nothing for a user who has said nothing, since they are scored too', async () => {
        await addUser();

        await expect(scoringVersion(orm(env.DB), 'ada')).resolves.toStrictEqual({
            versionId: 1,
            preferences: { sourcePriorities: [], likes: [], dislikes: [] },
        });
        await expect(scoringVersion(orm(env.DB), 'ada')).resolves.toMatchObject({ versionId: 1 });
        await expect(versions()).resolves.toHaveLength(1);
    });

    it('reads the rows in their order, and writes the first version', async () => {
        await preferences();

        await expect(scoringVersion(orm(env.DB), 'ada')).resolves.toStrictEqual({
            versionId: 1,
            preferences: {
                sourcePriorities: [
                    { source: 'Paper', kind: 'read', priority: 'favorite' },
                    { source: 'Paper: Science', kind: 'read', priority: 'favorite' },
                ],
                likes: [
                    {
                        name: 'Bridges',
                        description: 'How they stand.',
                        endsOn: undefined,
                        kinds: undefined,
                    },
                    {
                        name: 'Canals',
                        description: 'Any canal.',
                        endsOn: '2001-08-01',
                        kinds: undefined,
                    },
                ],
                dislikes: [{ name: 'Sport', description: 'All of it.', kinds: undefined }],
            },
        });
        const [version] = await rows<{ snapshot: string }>('SELECT snapshot FROM preferences_version');
        expect(JSON.parse(version?.snapshot ?? '')).toMatchObject({ dislikes: [{ name: 'Sport' }] });
    });

    it('answers the same version while nothing the scorer is told changes', async () => {
        await preferences();
        const database = orm(env.DB);
        await scoringVersion(database, 'ada');

        await run([
            "UPDATE source SET cadence = 'monthly'",
            'UPDATE follow SET active = 0',
            "UPDATE user_like SET note = 'Still mine.' WHERE name = 'Bridges'",
        ]);

        await expect(scoringVersion(database, 'ada')).resolves.toMatchObject({ versionId: 1 });
        await expect(versions()).resolves.toHaveLength(1);
    });

    it('writes one version for several changes, noted with the operations recorded since the last', async () => {
        await preferences();
        const database = orm(env.DB);
        await scoringVersion(database, 'ada');
        await run([
            "UPDATE preferences_version SET created_at = '2001-06-15T12:00:00.000Z', updated_at = '2001-06-15T12:00:00.000Z'",
            "UPDATE user_like SET description = 'Calmer.' WHERE name = 'Bridges'",
            'DELETE FROM user_dislike',
        ]);
        await database.insert(schema.settingsChange).values([
            { username: 'ada', via: 'restore', operation: 'like.edit', subject: 'like', subjectId: 1 },
            { username: 'ada', via: 'restore', operation: 'dislike.remove', subject: 'dislike', subjectId: 1 },
            { username: 'ada', via: 'restore', operation: 'like.edit', subject: 'like', subjectId: 1 },
        ]);

        await expect(scoringVersion(database, 'ada')).resolves.toMatchObject({
            versionId: 2,
            preferences: { likes: [{ description: 'Calmer.' }, { name: 'Canals' }], dislikes: [] },
        });
        await expect(scoringVersion(database, 'ada')).resolves.toMatchObject({ versionId: 2 });
        await expect(versions()).resolves.toStrictEqual([
            { id: 1, note: 'Changed outside the app' },
            { id: 2, note: 'like.edit, dislike.remove' },
        ]);
    });

    it('is of the text about the user too, and is one for each user', async () => {
        await preferences();
        const database = orm(env.DB);
        await scoringVersion(database, 'ada');
        await database.insert(schema.aboutUser).values({ username: 'grace', body: 'Reads slowly.' });

        await expect(scoringVersion(database, 'grace')).resolves.toMatchObject({
            versionId: 2,
            preferences: { about: 'Reads slowly.', likes: [] },
        });
        // The newest version is now another user's, and ada's is still their own latest.
        await expect(scoringVersion(database, 'ada')).resolves.toMatchObject({ versionId: 1 });
        await database.insert(schema.aboutUser).values({ username: 'ada', body: 'Reads fast.' });
        await expect(scoringVersion(database, 'ada')).resolves.toMatchObject({ versionId: 3 });
    });
});
