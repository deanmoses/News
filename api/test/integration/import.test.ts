import { ADD_SOURCES_MAX } from '@news/shared';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { orm, schema } from '../../src/db';
import { ORIGIN, addFollows, addUser, callAsUser } from '../helpers';

// Adding many sources at once, as an import does: by ada, while grace follows sources and turns some down.

const PAPER = { name: 'The Paper', kind: 'read', cadence: 'daily' } as const;

function added(site: string): object {
    return { name: `From ${site}`, feedUrl: `https://${site}.example/feed`, kind: 'read', cadence: 'weekly' };
}

async function add(...sources: object[]): Promise<Response> {
    const init = { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify({ sources }) };
    return callAsUser('/api/settings/sources/import', init, 'ada');
}

/** What the user has said of each feed, by its address. */
async function said(username: string): Promise<Record<string, boolean>> {
    const { follow, source } = schema;
    const rows = await orm(env.DB)
        .select({ feedUrl: source.feedUrl, active: follow.active })
        .from(follow)
        .innerJoin(source, eq(source.id, follow.sourceId))
        .where(eq(follow.username, username))
        .orderBy(source.id)
        .all();
    return Object.fromEntries(rows.map(({ feedUrl, active }) => [feedUrl, active]));
}

beforeEach(async () => {
    await addUser('ada');
    await addUser('grace');
    await orm(env.DB)
        .insert(schema.source)
        .values([
            { id: 1, ...PAPER, feedUrl: 'https://paper.example/feed' },
            { id: 2, ...PAPER, name: 'Loud', feedUrl: 'https://loud.example/feed' },
        ]);
});

describe('adding many sources at once', () => {
    it('follows each for the one who adds them alone, new or here already, and brings in their news once', async () => {
        await addFollows('grace', { sourceId: 1 });

        const response = await add(added('canal'), added('paper'), added('lock'), added('lock'));

        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({
            sources: [{ name: 'From canal' }, { name: 'The Paper', cadence: 'daily' }, { name: 'From lock' }],
        });
        await expect(said('ada')).resolves.toStrictEqual({
            'https://paper.example/feed': true,
            'https://canal.example/feed': true,
            'https://lock.example/feed': true,
        });
        await expect(said('grace')).resolves.toStrictEqual({ 'https://paper.example/feed': true });
        await expect(orm(env.DB).select().from(schema.run).all()).resolves.toMatchObject([{ username: 'ada' }]);
    });

    it('records each', async () => {
        await add(added('canal'), added('lock'));

        const changes = await orm(env.DB).select().from(schema.settingsChange).all();

        expect(changes.map(({ username, operation }) => [username, operation])).toStrictEqual([
            ['ada', 'source.add'],
            ['ada', 'source.add'],
        ]);
    });

    it('leaves one the user turned down as it is, and adds one only another turned down as if it were new', async () => {
        await addFollows('ada', { sourceId: 1, active: false, inactiveReason: 'Too long' });
        await addFollows('grace', { sourceId: 2, active: false, inactiveReason: 'Too loud' });

        const response = await add(added('paper'), added('loud'), added('canal'));

        await expect(response.json()).resolves.toMatchObject({
            sources: [{ active: false }, { name: 'From loud', active: true }, { active: true }],
        });
        await expect(said('grace')).resolves.toStrictEqual({ 'https://loud.example/feed': false });
    });

    it.each([
        {
            what: 'a private feed',
            sources: [added('canal'), { ...added('paid'), feedUrl: 'https://a.example/?key=1' }],
        },
        {
            what: 'more than it may be asked for',
            sources: Array.from({ length: ADD_SOURCES_MAX + 1 }, (_unused, index) => added(`site-${String(index)}`)),
        },
        { what: 'none', sources: [] },
    ])('adds nothing when given $what', async ({ sources }) => {
        const response = await add(...sources);

        expect(response.status).toBe(400);
        await expect(said('ada')).resolves.toStrictEqual({});
    });

    it('adds as many as it may be asked for', async () => {
        const sources = Array.from({ length: ADD_SOURCES_MAX }, (_unused, index) => added(`site-${String(index)}`));

        const response = await add(...sources);

        expect(response.status).toBe(200);
        expect(Object.keys(await said('ada'))).toHaveLength(ADD_SOURCES_MAX);
    });
});
