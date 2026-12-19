import { env } from 'cloudflare:workers';
import type { Day, Moment } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { type Orm, orm, schema } from '../../src/db';
import { addUser } from '../helpers';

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
    publishedOn: '2026-12-07' as Day,
} as const;
const ACCESS_TOKEN = { tokenHash: 'a'.repeat(64), username: 'ada', name: 'scripts', scope: 'full' } as const;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/v;

function database(): Orm {
    return orm(env.DB);
}

/** A database holding the source, the item and a preferences version, which the other tables point at. */
async function withItem(): Promise<Orm> {
    const db = database();
    await db.insert(schema.source).values(SOURCE);
    await db.insert(schema.item).values(ITEM);
    await addUser();
    await db.insert(schema.preferencesVersion).values({ username: 'ada', note: 'First', snapshot: '{}' });
    return db;
}

describe('a source row', () => {
    it('gets its defaults and timestamps from the database', async () => {
        const [row] = await database().insert(schema.source).values(SOURCE).returning();

        expect(row).toMatchObject({
            cadence: 'weekly',
            createdAt: expect.stringMatching(TIMESTAMP),
            updatedAt: expect.stringMatching(TIMESTAMP),
        });
    });

    it.each<{ name: string; row: Record<string, unknown>; constraint: string }>([
        { name: 'an unknown kind', row: { kind: 'smell' }, constraint: 'source_kind_check' },
        { name: 'a blank name', row: { name: ' ' }, constraint: 'source_name_check' },
        { name: 'a blank section', row: { section: ' ' }, constraint: 'source_section_check' },
        {
            name: 'a feed that is not a web address',
            row: { feedUrl: 'example.com/feed' },
            constraint: 'source_feed_url_check',
        },
        { name: 'an unknown cadence', row: { cadence: 'hourly' }, constraint: 'source_cadence_check' },
        { name: 'a blank ETag', row: { feedEtag: '' }, constraint: 'source_feed_etag_check' },
        {
            name: 'a parser version that is not a whole number',
            row: { feedParser: 'two', feedCollectedAt: '2026-12-07T08:00:00.000Z' },
            constraint: 'source_feed_parser_check',
        },
        {
            name: 'a parser version for a feed that never answered',
            row: { feedParser: 2 },
            constraint: 'source_feed_parser_needs_collected',
        },
        {
            name: 'a time the feed answered in another format',
            row: { feedCollectedAt: '2026-12-07 08:00' },
            constraint: 'source_feed_collected_at_format',
        },
        {
            name: 'an Apple Podcasts id on a source that is not a podcast',
            row: { applePodcastsId: 394_775_318 },
            constraint: 'source_apple_podcasts_id_check',
        },
        {
            name: 'an Apple Podcasts id that is not a whole number',
            row: { kind: 'listen', applePodcastsId: 'id394775318' },
            constraint: 'source_apple_podcasts_id_check',
        },
        {
            name: 'a blank description',
            row: { description: ' ' },
            constraint: 'source_description_check',
        },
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
        username: 'ada',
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
        await addUser();

        const insert = db
            .insert(schema.itemState)
            .values({ username: 'ada', itemId: ITEM.id, state: 'saved' } as unknown as schema.NewItemState);

        await expect(insert).rejects.toMatchObject(refusedBy('item_state_state_check'));
    });

    it('refuse a place that is none, for a close and for an open', async () => {
        const db = await withItem();
        await addUser();
        const nowhere = 'the moon' as unknown as schema.NewItemState['place'];

        const close = db
            .insert(schema.itemState)
            .values({ username: 'ada', itemId: ITEM.id, state: 'read', place: nowhere });
        const open = db.insert(schema.itemOpen).values({ username: 'ada', itemId: ITEM.id, place: nowhere ?? 'tab' });

        await expect(close).rejects.toMatchObject(refusedBy('item_state_place_check'));
        await expect(open).rejects.toMatchObject(refusedBy('item_open_place_check'));
    });

    it('refuse a count of no times', async () => {
        const db = await withItem();
        await addUser();

        const insert = db.insert(schema.timesDone).values({ username: 'ada', act: 'restore', times: 0 });

        await expect(insert).rejects.toMatchObject(refusedBy('times_done_times_check'));
    });

    it('go when the item goes', async () => {
        const db = await withItem();
        await db.insert(schema.score).values(SCORE);
        await addUser();
        await db.insert(schema.itemState).values({ username: 'ada', itemId: ITEM.id, state: 'read' });
        await db.insert(schema.source).values({ ...SOURCE, feedUrl: 'https://example.com/science/feed' });
        await db.insert(schema.itemAlsoIn).values({ itemId: ITEM.id, sourceId: 2 });
        await db.insert(schema.itemGuid).values({ itemId: ITEM.id, sourceId: 2, guid: 'a' });
        await db.insert(schema.cluster).values({ label: 'A new bridge' });
        await db.insert(schema.clusterItem).values({ itemId: ITEM.id, clusterId: 1 });

        await db.delete(schema.item);

        await expect(db.select().from(schema.score)).resolves.toStrictEqual([]);
        await expect(db.select().from(schema.itemState)).resolves.toStrictEqual([]);
        await expect(db.select().from(schema.clusterItem)).resolves.toStrictEqual([]);
        await expect(db.select().from(schema.itemAlsoIn)).resolves.toStrictEqual([]);
        await expect(db.select().from(schema.itemGuid)).resolves.toStrictEqual([]);
    });

    it('refuse a blank guid', async () => {
        const db = await withItem();

        const insert = db.insert(schema.itemGuid).values({ itemId: ITEM.id, sourceId: 1, guid: ' ' });

        await expect(insert).rejects.toMatchObject(refusedBy('item_guid_guid_check'));
    });
});

describe('a user’s side of a source', () => {
    it.each<{ name: string; row: Record<string, unknown>; constraint: string }>([
        { name: 'a following that is neither yes nor no', row: { active: 2 }, constraint: 'follow_active_check' },
        {
            name: 'a blank reason for not following',
            row: { active: false, inactiveReason: ' ' },
            constraint: 'follow_inactive_reason_check',
        },
        {
            name: 'a reason for not following one that is followed',
            row: { inactiveReason: 'Too frequent.' },
            constraint: 'follow_inactive_reason_needs_inactive',
        },
        { name: 'an unknown priority', row: { priority: 'adored' }, constraint: 'follow_priority_check' },
    ])('refuses $name', async ({ row, constraint }) => {
        const db = database();
        await db.insert(schema.source).values(SOURCE);
        await addUser();
        const values = { username: 'ada', sourceId: 1, active: true, ...row };

        const {
            username,
            sourceId,
            active,
            inactiveReason = null,
            priority = 'normal',
        } = {
            inactiveReason: undefined,
            priority: undefined,
            ...values,
        };
        // Past Drizzle, whose boolean column would turn a 2 into a 1.
        const insert = env.DB.prepare(
            `INSERT INTO follow (username, source_id, active, inactive_reason, priority)
             VALUES (?, ?, ?, ?, ?)`,
        )
            .bind(username, sourceId, Number(active), inactiveReason, priority)
            .run();

        await expect(insert).rejects.toThrow(`constraint failed: ${constraint}`);
    });
});

describe('a row about asking a source again', () => {
    const AT = '2026-12-07T08:00:00.000Z';

    it.each<{ name: string; row: Record<string, unknown>; constraint: string }>([
        { name: 'an unknown subject', row: { subject: 'page' }, constraint: 'source_retry_subject_check' },
        { name: 'a blank error', row: { error: ' ', failingSince: AT }, constraint: 'source_retry_error_check' },
        { name: 'an error since no time', row: { error: 'HTTP 503' }, constraint: 'source_retry_failing_has_error' },
        { name: 'a feed with nothing wrong', row: { subject: 'feed' }, constraint: 'source_retry_feed_has_error' },
        {
            name: 'a next time in another format',
            row: { nextAt: '2026-12-07 08:00' },
            constraint: 'source_retry_next_at_format',
        },
    ])('refuses $name', async ({ row, constraint }) => {
        const db = orm(env.DB);
        await db.insert(schema.source).values(SOURCE);
        const good = { sourceId: 1, subject: 'apple', askedAt: AT, nextAt: AT };

        const insert = db
            .insert(schema.sourceRetry)
            .values({ ...good, ...row } as typeof schema.sourceRetry.$inferInsert);

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });
});

describe('a preference row', () => {
    const LIKE = { name: 'Bridges', description: 'How they are built.', position: 0 } as const;

    it.each<{ name: string; row: Record<string, unknown>; constraint: string }>([
        {
            name: 'an end that is not a day',
            row: { endsOn: 'next spring' },
            constraint: 'user_like_ends_on_format',
        },
        { name: 'a list of no kinds', row: { kinds: [] }, constraint: 'user_like_kinds_check' },
    ])('refuses a like with $name', async ({ row, constraint }) => {
        const insert = database()
            .insert(schema.userLike)
            .values({ username: 'ada', ...LIKE, ...row } as schema.NewLike);

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });

    it('refuses a blank text about a user', async () => {
        const insert = database().insert(schema.aboutUser).values({ username: 'ada', body: ' ' });

        await expect(insert).rejects.toMatchObject(refusedBy('about_user_body_check'));
    });

    it.each([-1, 1.5, 'first'])('refuses a position of %s', async (position) => {
        const insert = database()
            .insert(schema.userLike)
            .values({ username: 'ada', ...LIKE, position } as schema.NewLike);

        await expect(insert).rejects.toMatchObject(refusedBy('user_like_position_check'));
    });

    it('refuses a version whose snapshot is not a JSON object', async () => {
        const insert = database()
            .insert(schema.preferencesVersion)
            .values({ username: 'ada', note: 'First', snapshot: '[]' });

        await expect(insert).rejects.toMatchObject(refusedBy('preferences_version_snapshot_check'));
    });
});

describe('a run row', () => {
    const RUN = { instanceId: 'a-run', startedBy: 'hand' } as const;
    const FINISHED = '2026-12-07T08:00:00.000Z' as Moment;

    it('is the one unfinished run of its user, and holds nobody else up', async () => {
        await addUser('ada');
        await addUser('grace');
        const add = async (instanceId: string, own: Partial<typeof schema.run.$inferInsert>): Promise<unknown> =>
            database()
                .insert(schema.run)
                .values({ instanceId, startedBy: 'hand', ...own });
        await add('first', { username: 'ada' });

        await expect(add('second', { username: 'ada' })).rejects.toMatchObject({
            cause: { message: expect.stringContaining('run.username') as string },
        });
        await add('finished', { username: 'ada', finishedAt: FINISHED });
        await add('hers', { username: 'grace', isGrouping: true });
        await add('daily', {});
        await add('another daily', {});
        await expect(add('also grouping', { isGrouping: true })).rejects.toMatchObject({
            cause: { message: expect.stringContaining('run.is_grouping') as string },
        });

        await expect(database().select().from(schema.run).all()).resolves.toHaveLength(5);
    });

    it.each<{ name: string; row: Partial<typeof schema.run.$inferInsert>; constraint: string }>([
        {
            name: 'a cron expression on a run the schedule did not start',
            row: { cron: '0 13 * * *' },
            constraint: 'run_cron_is_the_schedules',
        },
        {
            name: 'a scheduled run with no cron expression',
            row: { startedBy: 'schedule' },
            constraint: 'run_cron_is_the_schedules',
        },
        { name: 'a summary before it has ended', row: { summary: '{}' }, constraint: 'run_ending_needs_finished' },
        { name: 'an error before it has ended', row: { error: 'It broke.' }, constraint: 'run_ending_needs_finished' },
        {
            name: 'a summary that is not a JSON object',
            row: { finishedAt: FINISHED, summary: '[]' },
            constraint: 'run_summary_check',
        },
    ])('refuses $name', async ({ row, constraint }) => {
        const insert = database()
            .insert(schema.run)
            .values({ ...RUN, ...row });

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });
});

describe('a login row', () => {
    const PASSKEY = { credentialId: 'credential', username: 'ada', publicKey: 'key' } as const;

    it.each([
        { name: 'on a day that is not a time', removedAt: 'yesterday', constraint: 'user_removed_at_format' },
        {
            name: 'before they were added',
            removedAt: '2001-06-15T12:34:56.789Z',
            constraint: 'user_removed_after_created',
        },
    ])('refuses a user removed $name', async ({ removedAt, constraint }) => {
        const insert = database().insert(schema.user).values({ username: 'ada', removedAt });

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });

    it.each<{ name: string; row: Record<string, unknown>; constraint: string }>([
        { name: 'a sign count that is not a number', row: { counter: 'many' }, constraint: 'passkey_counter_check' },
        {
            name: 'transports that are not a list',
            row: { transports: { internal: true } },
            constraint: 'passkey_transports_check',
        },
    ])('refuses a passkey with $name', async ({ row, constraint }) => {
        const db = database();
        await addUser();

        const insert = db.insert(schema.passkey).values({ ...PASSKEY, ...row } as typeof schema.passkey.$inferInsert);

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });

    it.for([
        {
            name: 'a hash that is not SHA-256 in hex',
            row: { tokenHash: 'ABC' },
            constraint: 'access_token_token_hash_format',
        },
        { name: 'a blank name', row: { name: ' ' }, constraint: 'access_token_name_check' },
        { name: 'a scope that is not one', row: { scope: 'admin' }, constraint: 'access_token_scope_check' },
        {
            name: 'a last day that is not a time',
            row: { expiresAt: 'never' },
            constraint: 'access_token_expires_at_format',
        },
        {
            name: 'a use before it was made',
            row: { lastUsedAt: '2001-06-15T12:34:56.789Z' },
            constraint: 'access_token_used_after_created',
        },
    ])('refuses an access token with $name', async ({ row, constraint }) => {
        const db = database();
        await addUser();

        const insert = db
            .insert(schema.accessToken)
            .values({ ...ACCESS_TOKEN, ...row } as typeof schema.accessToken.$inferInsert);

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });

    it('refuses a second access token of one name for one user', async () => {
        const db = database();
        await addUser();
        await db.insert(schema.accessToken).values(ACCESS_TOKEN);

        const insert = db.insert(schema.accessToken).values({ ...ACCESS_TOKEN, tokenHash: 'b'.repeat(64) });

        await expect(insert).rejects.toMatchObject({
            cause: { message: expect.stringContaining('access_token.username, access_token.name') },
        });
    });

    it('refuses a blank spent challenge', async () => {
        const insert = database()
            .insert(schema.spentChallenge)
            .values({ challenge: ' ', expiresAt: '2026-12-07T08:00:00.000Z' });

        await expect(insert).rejects.toMatchObject(refusedBy('spent_challenge_challenge_check'));
    });
});

describe('a settings change row', () => {
    const CHANGE = { username: 'ada', via: 'session', operation: 'source.add', subject: 'source' } as const;

    it.each<{ name: string; row: Record<string, unknown>; constraint: string }>([
        { name: 'a way in that is not one', row: { via: 'post' }, constraint: 'settings_change_via_check' },
        { name: 'nobody behind a session', row: { username: null }, constraint: 'settings_change_username_by_via' },
        {
            name: 'somebody behind the pipeline',
            row: { via: 'pipeline' },
            constraint: 'settings_change_username_by_via',
        },
        { name: 'a blank token name', row: { tokenName: ' ' }, constraint: 'settings_change_token_name_check' },
        {
            name: 'a token name without a token',
            row: { tokenName: 'scripts' },
            constraint: 'settings_change_token_name_by_via',
        },
        { name: 'a token without its name', row: { via: 'token' }, constraint: 'settings_change_token_name_by_via' },
        { name: 'a blank operation', row: { operation: ' ' }, constraint: 'settings_change_operation_check' },
        { name: 'a subject that is not one', row: { subject: 'item' }, constraint: 'settings_change_subject_check' },
        { name: 'a before that is not JSON', row: { before: '{' }, constraint: 'settings_change_before_check' },
        { name: 'an after that is not JSON', row: { after: '{' }, constraint: 'settings_change_after_check' },
        { name: 'a blank why', row: { why: '' }, constraint: 'settings_change_why_check' },
    ])('is refused with $name', async ({ row, constraint }) => {
        const db = database();
        await addUser();

        const insert = db
            .insert(schema.settingsChange)
            .values({ ...CHANGE, ...row } as typeof schema.settingsChange.$inferInsert);

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });

    it('is kept for the pipeline with nobody behind it, and for a restore with its user or, as the first were, without', async () => {
        const db = database();
        await addUser();

        await db.insert(schema.settingsChange).values([
            { via: 'pipeline', operation: 'source.set_apple_podcasts_id', subject: 'source', subjectId: 1 },
            { via: 'restore', operation: 'settings.restore', subject: 'settings' },
            { username: 'ada', via: 'restore', operation: 'settings.restore', subject: 'settings' },
        ]);

        await expect(db.select().from(schema.settingsChange).all()).resolves.toHaveLength(3);
    });
});

describe('a trial row', () => {
    const TRIAL = { username: 'ada', proposal: '{}', base: '{}' } as const;
    const FINISHED = '2026-12-07T08:00:00.000Z' as Moment;

    async function withUser(): Promise<Orm> {
        const db = await withItem();
        await addUser();
        return db;
    }

    it.each<{ name: string; row: Partial<typeof schema.trial.$inferInsert>; constraint: string }>([
        { name: 'a blank note', row: { note: ' ' }, constraint: 'trial_note_check' },
        { name: 'a proposal that is not a JSON object', row: { proposal: '[]' }, constraint: 'trial_proposal_check' },
        { name: 'a base that is not a JSON object', row: { base: 'none' }, constraint: 'trial_base_check' },
        { name: 'an outcome before it has ended', row: { outcome: '{}' }, constraint: 'trial_ending_needs_finished' },
        {
            name: 'an error before it has ended',
            row: { error: 'It broke.' },
            constraint: 'trial_ending_needs_finished',
        },
        {
            name: 'an outcome that is not a JSON object',
            row: { finishedAt: FINISHED, outcome: '[]' },
            constraint: 'trial_outcome_check',
        },
        { name: 'a blank error', row: { finishedAt: FINISHED, error: '' }, constraint: 'trial_error_check' },
    ])('refuses $name', async ({ row, constraint }) => {
        const db = await withUser();

        const insert = db.insert(schema.trial).values({ ...TRIAL, ...row });

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });

    it('is the only one its user has', async () => {
        const db = await withUser();
        await db.insert(schema.trial).values(TRIAL);

        const second = db.insert(schema.trial).values(TRIAL);

        await expect(second).rejects.toMatchObject({ cause: { message: expect.stringContaining('trial.username') } });
    });

    it.each<{ name: string; row: Partial<typeof schema.trialScore.$inferInsert>; constraint: string }>([
        { name: 'a score over 100', row: { score: 101 }, constraint: 'trial_score_score_range' },
        { name: 'a blank category', row: { category: '' }, constraint: 'trial_score_category_check' },
        { name: 'a blank topic', row: { topic: ' ' }, constraint: 'trial_score_topic_check' },
        { name: 'a blank model', row: { model: '' }, constraint: 'trial_score_model_check' },
    ])('refuses a score of its own with $name', async ({ row, constraint }) => {
        const db = await withUser();
        await db.insert(schema.trial).values({ ...TRIAL, id: 1 });

        const insert = db.insert(schema.trialScore).values({
            trialId: 1,
            itemId: ITEM.id,
            score: 60,
            category: 'keep',
            topic: 'Science',
            reason: '',
            model: 'test-model',
            ...row,
        });

        await expect(insert).rejects.toMatchObject(refusedBy(constraint));
    });

    it('takes its scores with it when it is removed', async () => {
        const db = await withUser();
        await db.insert(schema.trial).values({ ...TRIAL, id: 1 });
        await db.insert(schema.trialScore).values({
            trialId: 1,
            itemId: ITEM.id,
            score: 60,
            category: 'keep',
            topic: 'Science',
            reason: '',
            model: 'm',
        });

        await db.delete(schema.trial);

        await expect(db.select().from(schema.trialScore).all()).resolves.toStrictEqual([]);
    });
});

describe('following another user', () => {
    it('is never of oneself', async () => {
        await addUser();

        const insert = orm(env.DB).insert(schema.userFollow).values({ username: 'ada', followed: 'ada' });

        await expect(insert).rejects.toMatchObject(refusedBy('user_follow_not_self'));
    });
});
