import { env } from 'cloudflare:workers';
import type { Day } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { scoringVersion } from '../../src/settings/version';
import { addFollows } from '../helpers';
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
            feedUrl: 'https://paper.example/science',
            kind: 'read',
        },
        { name: 'Gone', feedUrl: 'https://gone.example/feed', kind: 'read' },
    ]);
    const trusted = { stance: 'favourite', stanceNote: 'Trusted.' } as const;
    await addFollows('ada', { sourceId: 1, ...trusted }, { sourceId: 2, ...trusted }, { sourceId: 3, active: false });
    // Another reader's stance is nothing to ada's scorer.
    await addFollows('grace', { sourceId: 3, stance: 'exempt' });
    await database.insert(schema.interest).values([
        {
            username: 'ada',
            name: 'Canals',
            description: 'Any canal.',
            strength: 'boost',
            position: 1,
            endsOn: '2001-08-01' as Day,
            itemCap: 2,
        },
        {
            username: 'ada',
            name: 'Bridges',
            description: 'How they stand.',
            strength: 'priority',
            position: 0,
            note: 'Mine alone.',
        },
    ]);
    await database
        .insert(schema.exclusion)
        .values({ username: 'ada', name: 'Sport', description: 'All of it.', position: 0 });
    await database.insert(schema.styleRule).values({ username: 'ada', body: 'Calm.', position: 0 });
    await database
        .insert(schema.example)
        .values({ username: 'ada', title: 'A fine piece', verdict: 'liked', position: 0 });
}

async function versions(): Promise<{ id: number; note: string }[]> {
    return rows('SELECT id, note FROM preferences_version ORDER BY id');
}

describe(scoringVersion, () => {
    it('answers null, and writes nothing, before anything is set', async () => {
        await expect(scoringVersion(orm(env.DB), 'ada')).resolves.toBeNull();
        await expect(versions()).resolves.toStrictEqual([]);
    });

    it('reads the rows in their order, each stance once, and writes the first version', async () => {
        await preferences();

        await expect(scoringVersion(orm(env.DB), 'ada')).resolves.toStrictEqual({
            versionId: 1,
            preferences: {
                sourceStances: [{ source: 'Paper', stance: 'favourite', note: 'Trusted.' }],
                interests: [
                    {
                        name: 'Bridges',
                        description: 'How they stand.',
                        strength: 'priority',
                        endsOn: undefined,
                        itemCap: undefined,
                        kinds: undefined,
                    },
                    {
                        name: 'Canals',
                        description: 'Any canal.',
                        strength: 'boost',
                        endsOn: '2001-08-01',
                        itemCap: 2,
                        kinds: undefined,
                    },
                ],
                exclusions: [{ name: 'Sport', description: 'All of it.', kinds: undefined }],
                styleRules: ['Calm.'],
                examples: [{ title: 'A fine piece', verdict: 'liked', note: undefined }],
            },
        });
        const [version] = await rows<{ snapshot: string }>('SELECT snapshot FROM preferences_version');
        expect(JSON.parse(version?.snapshot ?? '')).toMatchObject({ styleRules: ['Calm.'] });
    });

    it('answers the same version while nothing the scorer is told changes', async () => {
        await preferences();
        const database = orm(env.DB);
        await scoringVersion(database, 'ada');

        await run([
            "UPDATE source SET cadence = 'monthly'",
            'UPDATE follow SET active = 0',
            "UPDATE interest SET note = 'Still mine.' WHERE name = 'Bridges'",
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
            "UPDATE style_rule SET body = 'Calmer.'",
            'DELETE FROM exclusion',
        ]);
        await database.insert(schema.settingsChange).values([
            { via: 'restore', operation: 'style_rule.edit', subject: 'style_rule', subjectId: 1 },
            { via: 'restore', operation: 'exclusion.remove', subject: 'exclusion', subjectId: 1 },
            { via: 'restore', operation: 'style_rule.edit', subject: 'style_rule', subjectId: 1 },
        ]);

        await expect(scoringVersion(database, 'ada')).resolves.toMatchObject({
            versionId: 2,
            preferences: { styleRules: ['Calmer.'], exclusions: [] },
        });
        await expect(scoringVersion(database, 'ada')).resolves.toMatchObject({ versionId: 2 });
        await expect(versions()).resolves.toStrictEqual([
            { id: 1, note: 'Changed outside the app' },
            { id: 2, note: 'style_rule.edit, exclusion.remove' },
        ]);
    });

    it('is of the text about the reader too, and is one for each reader', async () => {
        await preferences();
        const database = orm(env.DB);
        await scoringVersion(database, 'ada');
        await database.insert(schema.aboutReader).values({ username: 'grace', body: 'Reads slowly.' });

        await expect(scoringVersion(database, 'grace')).resolves.toMatchObject({
            versionId: 2,
            preferences: { about: 'Reads slowly.', interests: [], styleRules: [] },
        });
        // The newest version is now another reader's, and ada's is still their own latest.
        await expect(scoringVersion(database, 'ada')).resolves.toMatchObject({ versionId: 1 });
        await database.insert(schema.aboutReader).values({ username: 'ada', body: 'Reads fast.' });
        await expect(scoringVersion(database, 'ada')).resolves.toMatchObject({ versionId: 3 });
    });
});
