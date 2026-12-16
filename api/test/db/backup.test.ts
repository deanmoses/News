import { SETTINGS } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import example from '../../settings.example.json';
import { orm } from '../../src/db';
import { backUpSettings } from '../../src/pipeline/backup';
import { readSettings } from '../../src/settings/read';
import { restoreStatements } from '../../src/settings/restore';
import { addFollows, addUser } from '../helpers';
import { run } from './run';

const SAVED = valibot.parse(SETTINGS, example);
const NOW = new Date('2026-12-14T13:00:00.000Z');

/** The text of an object in the bucket, or undefined when there is none. */
async function stored(key: string): Promise<string | undefined> {
    const object = await env.BACKUP.get(key);
    return object?.text();
}

async function keys(): Promise<string[]> {
    const { objects } = await env.BACKUP.list();
    return objects.map((object) => object.key).toSorted();
}

describe('the settings backup', () => {
    beforeEach(async () => addUser());

    it('writes nothing before anything is set', async () => {
        await expect(backUpSettings(env, NOW)).resolves.toStrictEqual({ settingsBackedUp: null });
        await expect(keys()).resolves.toStrictEqual([]);
    });

    it('writes the latest copy and a history entry, and the copy restores the same rows', async () => {
        await run(restoreStatements('ada', SAVED));

        await expect(backUpSettings(env, NOW)).resolves.toStrictEqual({ settingsBackedUp: NOW.toISOString() });

        await expect(keys()).resolves.toStrictEqual([
            'history/2026-12-14T13:00:00.000Z/ada/settings.json',
            'history/2026-12-14T13:00:00.000Z/changes.json',
            'latest/ada/settings.json',
            'latest/changes.json',
        ]);
        const copy = valibot.parse(SETTINGS, JSON.parse((await stored('latest/ada/settings.json')) ?? ''));
        expect(copy).toStrictEqual(SAVED);
        await run(['DELETE FROM follow', 'DELETE FROM source', ...restoreStatements('ada', copy)]);
        await expect(readSettings(orm(env.DB), 'ada')).resolves.toStrictEqual({
            ...SAVED,
            sources: SAVED.sources.map((source, index) => ({ ...source, id: SAVED.sources.length + index + 1 })),
        });
    });

    it('holds a source that was turned off without a reason', async () => {
        await run([...restoreStatements('ada', SAVED), 'UPDATE follow SET active = 0 WHERE source_id = 2']);

        await backUpSettings(env, NOW);

        const copy = valibot.parse(SETTINGS, JSON.parse((await stored('latest/ada/settings.json')) ?? ''));
        expect(copy.sources[1]).toMatchObject({ id: 2, active: false, inactiveReason: null });
    });

    it('writes nothing when nothing has changed, and a new entry when something has', async () => {
        await run(restoreStatements('ada', SAVED));
        await backUpSettings(env, NOW);

        const later = new Date('2026-12-15T13:00:00.000Z');
        await expect(backUpSettings(env, later)).resolves.toStrictEqual({ settingsBackedUp: null });

        await run(["UPDATE user_like SET description = 'Things that got much better.' WHERE id = 1"]);
        await expect(backUpSettings(env, later)).resolves.toStrictEqual({ settingsBackedUp: later.toISOString() });

        await expect(keys()).resolves.toHaveLength(5);
        await expect(stored('latest/ada/settings.json')).resolves.toContain('Things that got much better.');
        await expect(stored('history/2026-12-14T13:00:00.000Z/ada/settings.json')).resolves.not.toContain(
            'much better',
        );
    });

    it('takes away the latest copy in the old two formats, and leaves their history', async () => {
        const old = ['latest/feeds.json', 'latest/preferences.json', 'history/2026-12-01T13:00:00.000Z/feeds.json'];
        await Promise.all(old.map(async (key) => env.BACKUP.put(key, '[]')));
        await run(restoreStatements('ada', SAVED));

        await backUpSettings(env, NOW);

        await expect(keys()).resolves.toStrictEqual([
            'history/2026-12-01T13:00:00.000Z/feeds.json',
            'history/2026-12-14T13:00:00.000Z/ada/settings.json',
            'history/2026-12-14T13:00:00.000Z/changes.json',
            'latest/ada/settings.json',
            'latest/changes.json',
        ]);
    });

    it('keeps with each entry the changes recorded since the entry before, each once', async () => {
        await run(restoreStatements('ada', SAVED));
        await backUpSettings(env, NOW);
        const first = JSON.parse((await stored('history/2026-12-14T13:00:00.000Z/changes.json')) ?? '') as unknown;
        expect(first).toMatchObject([{ id: 1, via: 'restore', operation: 'settings.restore' }]);

        await run([
            "UPDATE source SET cadence = 'daily' WHERE id = 1",
            `INSERT INTO settings_change (via, operation, subject, subject_id, why)
             VALUES ('pipeline', 'source.set_cadence', 'source', 1, 'It publishes daily now.')`,
        ]);
        const later = new Date('2026-12-15T13:00:00.000Z');
        await backUpSettings(env, later);

        const second = JSON.parse((await stored('history/2026-12-15T13:00:00.000Z/changes.json')) ?? '') as unknown;
        expect(second).toMatchObject([{ id: 2, operation: 'source.set_cadence', why: 'It publishes daily now.' }]);
        await expect(backUpSettings(env, new Date('2026-12-16T13:00:00.000Z'))).resolves.toStrictEqual({
            settingsBackedUp: null,
        });
    });

    it('keeps a file for each user who has set something, and writes only the one that changed', async () => {
        await run(restoreStatements('ada', SAVED));
        await addUser('grace');
        await backUpSettings(env, NOW);
        await expect(stored('latest/ada/settings.json')).resolves.toBeDefined();
        await expect(stored('latest/grace/settings.json')).resolves.toBeUndefined();

        await addFollows('grace', { sourceId: 1 });
        const later = new Date('2026-12-15T13:00:00.000Z');
        await backUpSettings(env, later);

        const written = (await keys()).filter((key) => key.startsWith(`history/${later.toISOString()}/`));
        expect(written).toStrictEqual([`history/${later.toISOString()}/grace/settings.json`]);
        const copy = valibot.parse(SETTINGS, JSON.parse((await stored('latest/grace/settings.json')) ?? ''));
        expect(copy.sources.map(({ feedUrl, active }) => ({ feedUrl, active }))).toStrictEqual(
            SAVED.sources.map(({ feedUrl }, index) => ({ feedUrl, active: index === 0 })),
        );
    });

    it.for([
        {
            name: 'a feed turned down',
            statement:
                "INSERT INTO follow (username, source_id, active, inactive_reason) VALUES ('grace', 1, 0, 'Dull.')",
        },
        {
            name: 'a priority',
            statement: "INSERT INTO follow (username, source_id, active, priority) VALUES ('grace', 1, 0, 'favorite')",
        },
        { name: 'the text about them', statement: "INSERT INTO about_user (username, body) VALUES ('grace', 'Calm.')" },
        {
            name: 'a like',
            statement:
                "INSERT INTO user_like (username, name, description, position) VALUES ('grace', 'Canals', 'x', 0)",
        },
        {
            name: 'a dislike',
            statement:
                "INSERT INTO user_dislike (username, name, description, position) VALUES ('grace', 'Noise', 'x', 0)",
        },
    ])('keeps a file for a user who has set only $name', async ({ statement }) => {
        await run(restoreStatements('ada', SAVED));
        await addUser('grace');
        await run([statement]);

        await backUpSettings(env, NOW);

        await expect(stored('latest/grace/settings.json')).resolves.toBeDefined();
    });

    it('writes one new file for a user who cleared everything they had set, and no more as feeds change', async () => {
        await run(restoreStatements('ada', SAVED));
        await addFollows('grace', { sourceId: 1 });
        await backUpSettings(env, NOW);

        await run(["UPDATE follow SET active = 0 WHERE username = 'grace'"]);
        const cleared = '2026-12-15T13:00:00.000Z';
        await backUpSettings(env, new Date(cleared));
        await run(["UPDATE source SET name = 'Renamed' WHERE id = 1"]);
        await backUpSettings(env, new Date('2026-12-16T13:00:00.000Z'));

        const graces = (await keys()).filter((key) => key.includes('/grace/'));
        expect(graces).toStrictEqual([
            `history/${NOW.toISOString()}/grace/settings.json`,
            `history/${cleared}/grace/settings.json`,
            'latest/grace/settings.json',
        ]);
        await expect(stored('latest/grace/settings.json')).resolves.not.toContain('"active": true');
    });

    it('goes on from the one shared copy there was before settings had users', async () => {
        await run(restoreStatements('ada', SAVED));
        await env.BACKUP.put('latest/settings.json', '{}', { customMetadata: { lastChange: '1' } });

        await backUpSettings(env, NOW);

        await expect(keys()).resolves.toStrictEqual([
            'history/2026-12-14T13:00:00.000Z/ada/settings.json',
            'latest/ada/settings.json',
            'latest/changes.json',
        ]);
        await expect(backUpSettings(env, new Date('2026-12-15T13:00:00.000Z'))).resolves.toStrictEqual({
            settingsBackedUp: null,
        });
    });
});
