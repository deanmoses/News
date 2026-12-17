import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { removal } from '../../src/auth/removal';
import { orm, schema } from '../../src/db';
import { call } from '../helpers';
import { userCookie } from '../session';

const DAY_MS = 86_400_000;

/** Runs what api/scripts/remove-user.ts does. */
async function remove(username: string): Promise<void> {
    await env.DB.batch(removal(username).map((statement) => env.DB.prepare(statement)));
}

async function readingViewStatus(cookie: string): Promise<number> {
    const response = await call('/api/reading-view', { headers: { cookie } });
    return response.status;
}

beforeEach(async () => {
    const database = orm(env.DB);
    await database.insert(schema.user).values([{ username: 'ada' }, { username: 'grace' }]);
    for (const [index, username] of ['ada', 'grace'].entries()) {
        const tokenHash = String(index).repeat(64);
        await database.insert(schema.passkey).values({ credentialId: username, username, publicKey: 'key' });
        await database.insert(schema.invite).values({ tokenHash, username, expiresAt: '2100-01-01T00:00:00.000Z' });
        await database.insert(schema.accessToken).values({ tokenHash, username, name: 'tests', scope: 'full' });
    }
});

describe('removing a user', () => {
    it('ends the session they have, and nobody else’s', async () => {
        const ada = await userCookie('ada');
        const grace = await userCookie('grace');
        const before = await readingViewStatus(ada);

        await remove('ada');

        expect(before).toBe(200);
        await expect(readingViewStatus(ada)).resolves.toBe(401);
        await expect(readingViewStatus(grace)).resolves.toBe(200);
    });

    it('answers them nothing of the reading view, which is read while the login is checked', async () => {
        const cookie = await userCookie('ada');

        await remove('ada');
        const response = await call('/api/reading-view', { headers: { cookie } });

        await expect(response.json()).resolves.toStrictEqual({ errorMessage: 'Unauthorized' });
    });

    it('stops a session due for renewal from being renewed', async () => {
        const cookie = await userCookie('ada', Date.now() - 2 * DAY_MS);

        await remove('ada');
        const response = await call('/api/auth/status', { headers: { cookie } });

        await expect(response.json()).resolves.toStrictEqual({ username: null });
        expect(response.headers.get('set-cookie')).toBeNull();
    });

    it('deletes their ways in, and nobody else’s', async () => {
        await remove('ada');

        const database = orm(env.DB);
        const left = await Promise.all(
            [schema.passkey, schema.invite, schema.accessToken].map(async (table) =>
                database.select({ username: table.username }).from(table),
            ),
        );
        expect(left).toStrictEqual([[{ username: 'grace' }], [{ username: 'grace' }], [{ username: 'grace' }]]);
    });

    it('keeps the record of what they changed', async () => {
        const change = { username: 'ada', via: 'session', operation: 'source.add', subject: 'source' } as const;
        await orm(env.DB).insert(schema.settingsChange).values(change);

        await remove('ada');

        await expect(orm(env.DB).select().from(schema.settingsChange)).resolves.toMatchObject([{ username: 'ada' }]);
    });
});
