import { env } from 'cloudflare:workers';
import { momentOf, type TokenScope } from '@news/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { call } from '../helpers';

const TOKEN = 'access-token';
const HOUR_MS = 3_600_000;

/** Stores a token for ada, as api/scripts/token.ts does: the user if new, and only the hash of the token. */
async function store(scope: TokenScope = 'full', expiresAt: Date | null = null, token = TOKEN): Promise<void> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    await orm(env.DB).insert(schema.user).values({ username: 'ada' }).onConflictDoNothing();
    await orm(env.DB)
        .insert(schema.accessToken)
        .values({
            tokenHash: new Uint8Array(digest).toHex(),
            username: 'ada',
            name: 'tests',
            scope,
            expiresAt: expiresAt?.toISOString() ?? null,
        });
}

/** Sends a request as a script would: no cookie and no Origin, with `authorization` as given. */
async function callWith(authorization: string, path = '/api/reading-view', method = 'GET'): Promise<Response> {
    const body = method === 'GET' ? {} : { body: JSON.stringify({ ids: ['0123456789'] }) };
    return call(path, { method, headers: { authorization, 'content-type': 'application/json' }, ...body });
}

async function lastUsed(): Promise<string | null | undefined> {
    const row = await orm(env.DB).select({ lastUsedAt: schema.accessToken.lastUsedAt }).from(schema.accessToken).get();
    return row?.lastUsedAt;
}

describe('an access token', () => {
    it('lets a request with no session in', async () => {
        await store();

        const response = await callWith(`Bearer ${TOKEN}`);

        expect(response.status).toBe(200);
        expect(response.headers.get('set-cookie')).toBeNull();
    });

    it.for([
        { name: 'a token nobody was given', authorization: 'Bearer another-token' },
        { name: 'the token without the word Bearer', authorization: TOKEN },
        { name: 'the hash of the token', authorization: `Bearer ${'0'.repeat(64)}` },
        { name: 'nothing after Bearer', authorization: 'Bearer ' },
    ])('refuses $name', async ({ authorization }) => {
        await store();

        const response = await callWith(authorization);

        expect(response.status).toBe(401);
    });

    it('stops working after its last day', async () => {
        await store('full', new Date(Date.now() - 1000));

        const response = await callWith(`Bearer ${TOKEN}`);

        expect(response.status).toBe(401);
    });

    it('works until its last day', async () => {
        await store('full', new Date(Date.now() + HOUR_MS));

        const response = await callWith(`Bearer ${TOKEN}`);

        expect(response.status).toBe(200);
    });

    it('that only reads asks for anything and changes nothing', async () => {
        await store('read');

        const read = await callWith(`Bearer ${TOKEN}`);
        const write = await callWith(`Bearer ${TOKEN}`, '/api/item-state', 'DELETE');

        expect(read.status).toBe(200);
        expect(write.status).toBe(403);
        await expect(write.json()).resolves.toStrictEqual({ errorMessage: 'This token only reads' });
    });

    it('that is full changes what its user could', async () => {
        await store('full');

        const write = await callWith(`Bearer ${TOKEN}`, '/api/item-state', 'DELETE');

        expect(write.status).toBe(204);
    });

    it('stops working once its row is gone, which is how one is revoked', async () => {
        await store();
        await orm(env.DB).delete(schema.accessToken);

        const response = await callWith(`Bearer ${TOKEN}`);

        expect(response.status).toBe(401);
    });

    it('notes when it was used, and not again within the hour', async () => {
        await store();
        await expect(lastUsed()).resolves.toBeNull();

        await callWith(`Bearer ${TOKEN}`);
        const first = await lastUsed();
        await callWith(`Bearer ${TOKEN}`);

        expect(first).toMatch(/^\d{4}-\d{2}-\d{2}T/v);
        await expect(lastUsed()).resolves.toBe(first);
    });

    it('notes a use an hour after the last', async () => {
        await store();
        await callWith(`Bearer ${TOKEN}`);
        // Both timestamps are SQLite's, so the row is aged by moving them back together.
        const old = momentOf(new Date(Date.now() - 2 * HOUR_MS));
        await orm(env.DB)
            .update(schema.accessToken)
            .set({ createdAt: old, lastUsedAt: old })
            .where(eq(schema.accessToken.username, 'ada'));

        await callWith(`Bearer ${TOKEN}`);

        await expect(lastUsed()).resolves.not.toBe(old);
    });
});
