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

/**
 * The statements that make the database's feeds, and `username`'s settings, match `settings`, in the order to run them.
 * Feeds are matched by address, so their ids and items stay, and one the file does not list is one the user no longer
 * follows; what other users follow is left alone. The user's preference rows are replaced, with the ids the file
 * gives where no other user's row has taken one. The restore is recorded as one change.
 *
 * Throws when the file lists a feed twice. `username` has to be a user already.
 */
export function restoreStatements(username: string, settings: Settings): string[] {
    const { sources, about, likes, dislikes } = settings;
    if (new Set(sources.map(({ feedUrl }) => feedUrl)).size < sources.length) {
        throw new Error('The file lists a feed twice');
    }

    const owner = literal(username);
    return [
        ...sources.map((row) =>
            insert(
                'source',
                {
                    name: row.name,
                    feed_url: row.feedUrl,
                    kind: row.kind,
                    cadence: row.cadence,
                    apple_podcasts_id: row.applePodcastsId,
                },
                replacing('feed_url', ['name', 'kind', 'cadence', 'apple_podcasts_id']),
            ),
        ),
        `UPDATE follow SET active = 0, inactive_reason = NULL, priority = 'normal', updated_at = ${NOW_SQL.raw} WHERE username = ${owner}`,
        ...sources.filter(isSaid).map((row) =>
            insert(
                'follow',
                {
                    username,
                    source_id: { raw: `(SELECT id FROM source WHERE feed_url = ${literal(row.feedUrl)})` },
                    active: row.active,
                    inactive_reason: row.inactiveReason,
                    priority: row.priority,
                },
                replacing('username, source_id', ['active', 'inactive_reason', 'priority']),
            ),
        ),
        `DELETE FROM about_user WHERE username = ${owner}`,
        ...(about === null ? [] : [insert('about_user', { username, body: about })]),
        `DELETE FROM user_like WHERE username = ${owner}`,
        ...likes.map((row, index) => preferenceRow(schema.userLike, username, row, index)),
        `DELETE FROM user_dislike WHERE username = ${owner}`,
        ...dislikes.map((row, index) => preferenceRow(schema.userDislike, username, row, index)),
        insert('settings_change', { via: 'restore', operation: 'settings.restore', subject: 'settings' }),
    ];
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

/** The conflict clause that has a row already there, by `key`, take the new values of `columns`. */
function replacing(key: string, columns: readonly string[]): string {
    const set = columns.map((column) => `${column} = excluded.${column}`).join(', ');
    return `ON CONFLICT (${key}) DO UPDATE SET ${set}, updated_at = ${NOW_SQL.raw}`;
}
