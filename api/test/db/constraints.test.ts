import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { type Orm, orm, schema } from '../../src/db';

// Every rule about a single row is a constraint, so that no code path can write a row the rules forbid. These write
// rows straight to the tables and expect the database to refuse each one by name. Drizzle wraps D1's error, whose
// message names the constraint, as the cause.
function refusedBy(constraint: string): { cause: { message: string } } {
    return { cause: { message: expect.stringContaining(`constraint failed: ${constraint}`) } };
}

const SOURCE = { name: 'Example Magazine', feedUrl: 'https://example.com/feed', kind: 'read' } as const;
const ITEM = {
    id: '0123456789',
    sourceId: 1,
    title: 'How bridges are built',
    link: 'https://example.com/bridges',
    publishedOn: '2026-12-07',
} as const;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/v;

function database(): Orm {
    return orm(env.DB);
}

/** A database holding the source, the item and a preferences version, which the other tables point at. */
async function withItem(): Promise<Orm> {
    const db = database();
    await db.insert(schema.source).values(SOURCE);
    await db.insert(schema.item).values(ITEM);
    await db.insert(schema.preferencesVersion).values({ note: 'First', snapshot: '{}' });
    return db;
}

describe('a source row', () => {
    it('gets its defaults and timestamps from the database', async () => {
        const [row] = await database().insert(schema.source).values(SOURCE).returning();

        expect(row).toMatchObject({
            stance: 'normal',
            stanceNote: null,
            active: true,
            createdAt: expect.stringMatching(TIMESTAMP),
            updatedAt: expect.stringMatching(TIMESTAMP),
        });
    });

    it.each<{ name: string; row: Record<string, unknown>; constraint: string }>([
        { name: 'an unknown kind', row: { kind: 'smell' }, constraint: 'source_kind_check' },
        { name: 'an unknown stance', row: { stance: 'adored' }, constraint: 'source_stance_check' },
        { name: 'a blank name', row: { name: ' ' }, constraint: 'source_name_check' },
        {
            name: 'a feed that is not a web address',
            row: { feedUrl: 'example.com/feed' },
            constraint: 'source_feed_url_check',
        },
        { name: 'a blank stance note', row: { stanceNote: '' }, constraint: 'source_stance_note_check' },
        {
            name: 'a timestamp in another format',
            row: { createdAt: '2026-12-07' },
            constraint: 'source_created_at_format',
        },
    ])('refuses $name', async ({ row, constraint }) => {
        const insert = database()
            .insert(schema.source)
            .values({ ...SOURCE, ...row } as schema.NewSource);

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });
});

describe('an item row', () => {
    it.each<{ name: string; row: Record<string, unknown>; constraint: string }>([
        { name: 'an id that is not ten hex digits', row: { id: 'XYZ' }, constraint: 'item_id_format' },
        { name: 'a blank title', row: { title: '\n' }, constraint: 'item_title_check' },
        { name: 'a link that is not a web address', row: { link: '/bridges' }, constraint: 'item_link_check' },
        {
            name: 'a day that does not exist',
            row: { publishedOn: '2026-02-30' },
            constraint: 'item_published_on_format',
        },
        {
            name: 'a day with a time',
            row: { publishedOn: '2026-12-07T08:00:00Z' },
            constraint: 'item_published_on_format',
        },
        {
            name: 'an image that is not a web address',
            row: { imageUrl: 'cover.jpg' },
            constraint: 'item_image_url_check',
        },
    ])('refuses $name', async ({ row, constraint }) => {
        const db = database();
        await db.insert(schema.source).values(SOURCE);

        const insert = db.insert(schema.item).values({ ...ITEM, ...row } as schema.NewItem);

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });

    it('refuses a source that does not exist', async () => {
        const insert = database().insert(schema.item).values(ITEM);

        await expect(insert).rejects.toMatchObject({ cause: { message: expect.stringContaining('FOREIGN KEY') } });
    });
});

describe('the rows about an item', () => {
    const SCORE = {
        itemId: ITEM.id,
        score: 72,
        category: 'keep',
        topic: 'Technology',
        reason: 'How long-span bridges are designed.',
        model: 'claude-haiku-5-5',
        preferencesVersionId: 1,
    } as const;

    it.each([-1, 101, 72.5])('refuse a score of %d', async (score) => {
        const db = await withItem();

        const insert = db.insert(schema.score).values({ ...SCORE, score });

        await expect(insert).rejects.toMatchObject(refusedBy('score_score_range'));
    });

    it('refuse a state that is neither read nor skipped', async () => {
        const db = await withItem();

        const insert = db
            .insert(schema.itemState)
            .values({ itemId: ITEM.id, state: 'saved' } as unknown as schema.NewItemState);

        await expect(insert).rejects.toMatchObject(refusedBy('item_state_state_check'));
    });

    it('go when the item goes, and an example keeps its title', async () => {
        const db = await withItem();
        await db.insert(schema.score).values(SCORE);
        await db.insert(schema.itemState).values({ itemId: ITEM.id, state: 'read' });
        await db.insert(schema.story).values({ label: 'A new bridge' });
        await db.insert(schema.storyItem).values({ itemId: ITEM.id, storyId: 1 });
        await db.insert(schema.example).values({ title: ITEM.title, itemId: ITEM.id, verdict: 'liked', position: 0 });

        await db.delete(schema.item);

        await expect(db.select().from(schema.score)).resolves.toStrictEqual([]);
        await expect(db.select().from(schema.itemState)).resolves.toStrictEqual([]);
        await expect(db.select().from(schema.storyItem)).resolves.toStrictEqual([]);
        await expect(db.select().from(schema.example)).resolves.toMatchObject([{ title: ITEM.title, itemId: null }]);
    });
});

describe('a preference row', () => {
    const INTEREST = { name: 'Bridges', description: 'How they are built.', strength: 'boost', position: 0 } as const;

    it.each<{ name: string; row: Record<string, unknown>; constraint: string }>([
        { name: 'an unknown strength', row: { strength: 'mild' }, constraint: 'interest_strength_check' },
        { name: 'an end that is not a day', row: { endsOn: 'next spring' }, constraint: 'interest_ends_on_format' },
        { name: 'a cap of none', row: { pageCap: 0 }, constraint: 'interest_page_cap_check' },
        { name: 'an unknown way of being fed', row: { fedBy: 'rumour' }, constraint: 'interest_fed_by_check' },
        { name: 'an unknown want', row: { wants: 'flood' }, constraint: 'interest_wants_check' },
    ])('refuses an interest with $name', async ({ row, constraint }) => {
        const insert = database()
            .insert(schema.interest)
            .values({ ...INTEREST, ...row } as schema.NewInterest);

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });

    it('refuses a version whose snapshot is not a JSON object', async () => {
        const insert = database().insert(schema.preferencesVersion).values({ note: 'First', snapshot: '[]' });

        await expect(insert).rejects.toMatchObject(refusedBy('preferences_version_snapshot_check'));
    });
});
