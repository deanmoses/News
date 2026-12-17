import { type Dislike, type Like, SETTINGS, type Settings, type Source } from '@news/shared';
import { getTableColumns, getTableName } from 'drizzle-orm';
import * as valibot from 'valibot';
import * as schema from '../db/schema.ts';
import { NOW_SQL, insert, literal } from '../seed/sql.ts';

// Restoring the settings from a backup: the one change to them that no operation makes, because it has to work on a
// database the Worker cannot serve yet. api/scripts/restore.ts runs these statements through Wrangler. The file is a
// settings backup (api/src/pipeline/backup.ts), which is what `GET /api/settings` answers; api/settings.example.json
// shows one.

/** What a backup from before December 2026 calls what has been renamed since. */
const ONCE_PRIORITIES = new Map<unknown, string>([
    ['favourite', 'favorite'],
    ['exempt', 'always shown'],
]);

/** A settings backup of any age: what it has that there no longer is, such as style rules, is left out. */
export const BACKUP = valibot.pipe(
    valibot.looseObject({
        sources: valibot.array(valibot.looseObject({ stance: valibot.optional(valibot.unknown()) })),
        interests: valibot.optional(valibot.unknown()),
        exclusions: valibot.optional(valibot.unknown()),
    }),
    valibot.transform(({ sources, interests, exclusions, ...file }) => ({
        likes: interests,
        dislikes: exclusions,
        ...file,
        sources: sources.map(({ stance, ...source }) => ({
            priority: ONCE_PRIORITIES.get(stance) ?? stance,
            ...source,
        })),
    })),
    SETTINGS,
);

/** Whether these are the settings of a user who has set nothing, whatever feeds there are. */
export function isUnset({ sources, about, likes, dislikes }: Settings): boolean {
    return about === null && likes.length === 0 && dislikes.length === 0 && sources.every((source) => !isSaid(source));
}

/**
 * The statements that make `username`'s settings match `settings`, in the order to run them, and change nobody else's.
 * Feeds are everyone's and matched by address, the one they had in the file or have moved to since: one that is missing is added, and one that is there stays as it is. The
 * user has said nothing of a feed the file does not list. Their preference rows are replaced, with the ids the file
 * gives where no other user's row has taken one. The restore is recorded as one change of theirs.
 *
 * Throws when the file lists a feed twice. `username` has to be a user already.
 */
export function restoreStatements(username: string, settings: Settings): string[] {
    const { sources, about, likes, dislikes } = settings;
    if (new Set(sources.map(({ feedUrl }) => feedUrl)).size < sources.length) {
        throw new Error('The file lists a feed twice');
    }

    const owner = literal(username);
    const said = sources.filter((source) => isSaid(source));
    return [
        ...sources.map((row) =>
            insert(
                'source',
                {
                    name: row.name,
                    section: row.section,
                    feed_url: { raw: addressNow(row.feedUrl) },
                    kind: row.kind,
                    cadence: row.cadence,
                    apple_podcasts_id: row.applePodcastsId,
                    description: row.description,
                },
                'ON CONFLICT (feed_url) DO NOTHING',
            ),
        ),
        // The rows that stay keep when the user first said something of the feed, which new items are told by.
        `DELETE FROM follow WHERE username = ${owner} AND source_id NOT IN (
            SELECT id FROM source WHERE feed_url IN (${said.map(({ feedUrl }) => addressNow(feedUrl)).join(', ')})
        )`,
        ...said.map((row) =>
            insert(
                'follow',
                {
                    username,
                    source_id: { raw: `(SELECT id FROM source WHERE feed_url = ${addressNow(row.feedUrl)})` },
                    active: row.active,
                    inactive_reason: row.inactiveReason,
                    priority: row.priority,
                },
                `ON CONFLICT (username, source_id) DO UPDATE SET active = excluded.active,
                 inactive_reason = excluded.inactive_reason, priority = excluded.priority, updated_at = ${NOW_SQL.raw}`,
            ),
        ),
        `DELETE FROM about_user WHERE username = ${owner}`,
        ...(about === null ? [] : [insert('about_user', { username, body: about })]),
        `DELETE FROM user_like WHERE username = ${owner}`,
        ...likes.map((row, index) => preferenceRow(schema.userLike, username, row, index)),
        `DELETE FROM user_dislike WHERE username = ${owner}`,
        ...dislikes.map((row, index) => preferenceRow(schema.userDislike, username, row, index)),
        insert('settings_change', { username, via: 'restore', operation: 'settings.restore', subject: 'settings' }),
    ];
}

/**
 * Where the feed that a file has at `feedUrl` is now, as SQL: there still, where the record of changes says it moved to since, or
 * there for want of any such feed.
 */
function addressNow(feedUrl: string): string {
    const address = literal(feedUrl);
    return `coalesce(
        (SELECT feed_url FROM source WHERE feed_url = ${address}),
        (SELECT source.feed_url FROM settings_change JOIN source ON source.id = settings_change.subject_id
         WHERE operation = 'source.move' AND json_extract(before, '$.feedUrl') = ${address}
         ORDER BY settings_change.id DESC LIMIT 1),
        ${address}
    )`;
}

/**
 * The id a file gives a row of `table`, or none, for the database to give it the next, when another user's row has it.
 * The user's own rows are gone by the time this is asked.
 */
function freeId(table: string, id: number): { raw: string } {
    return { raw: `(SELECT ${literal(id)} WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE id = ${literal(id)}))` };
}

/** The statement that puts a row of the file in its list, every field in the column that keeps it. */
function preferenceRow(
    table: typeof schema.userLike | typeof schema.userDislike,
    username: string,
    { id, ...fields }: Like | Dislike,
    position: number,
): string {
    const name = getTableName(table);
    const columns = new Map(Object.entries<{ name: string }>(getTableColumns(table)));
    const kept = Object.entries<string | string[] | null>(fields).map(([field, value]) => {
        const column = columns.get(field);
        if (column === undefined) {
            throw new Error(`${name} has no column for ${field}`);
        }
        return [column.name, typeof value === 'object' && value !== null ? JSON.stringify(value) : value] as const;
    });
    return insert(name, { id: freeId(name, id), username, position, ...Object.fromEntries(kept) });
}

/** Whether the file says anything of the user's about a feed, and does not only list it as one there is. */
function isSaid({ active, inactiveReason, priority }: Source): boolean {
    return active || inactiveReason !== null || priority !== 'normal';
}
