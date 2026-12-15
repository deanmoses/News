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
const ONCE_STANCES = new Map<unknown, string>([
    ['favourite', 'favorite'],
    ['exempt', 'always shown'],
]);

/** A settings backup of any age: what it has that there no longer is, such as style rules, is left out. */
export const BACKUP = valibot.pipe(
    valibot.looseObject({
        sources: valibot.array(valibot.looseObject({ stance: valibot.unknown() })),
        interests: valibot.optional(valibot.unknown()),
        exclusions: valibot.optional(valibot.unknown()),
    }),
    valibot.transform(({ sources, interests, exclusions, ...file }) => ({
        likes: interests,
        dislikes: exclusions,
        ...file,
        sources: sources.map((source) => ({ ...source, stance: ONCE_STANCES.get(source.stance) ?? source.stance })),
    })),
    SETTINGS,
);

/**
 * The statements that make the database's feeds, and `reader`'s settings, match `settings`, in the order to run them.
 * Feeds are matched by address, so their ids and items stay, and one the file does not list is one the reader no longer
 * follows; what other readers follow is left alone. The reader's preference rows are replaced, with the ids the file
 * gives where no other reader's row has taken one. The restore is recorded as one change.
 *
 * Throws when the file lists a feed twice. `reader` has to be a user already.
 */
export function restoreStatements(reader: string, settings: Settings): string[] {
    const { sources, about, likes, dislikes } = settings;
    if (new Set(sources.map(({ feedUrl }) => feedUrl)).size < sources.length) {
        throw new Error('The file lists a feed twice');
    }

    const username = literal(reader);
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
        `UPDATE follow SET active = 0, inactive_reason = NULL, stance = 'normal', updated_at = ${NOW_SQL.raw} WHERE username = ${username}`,
        ...sources.filter(isSaid).map((row) =>
            insert(
                'follow',
                {
                    username: reader,
                    source_id: { raw: `(SELECT id FROM source WHERE feed_url = ${literal(row.feedUrl)})` },
                    active: row.active,
                    inactive_reason: row.inactiveReason,
                    stance: row.stance,
                },
                replacing('username, source_id', ['active', 'inactive_reason', 'stance']),
            ),
        ),
        `DELETE FROM about_reader WHERE username = ${username}`,
        ...(about === null ? [] : [insert('about_reader', { username: reader, body: about })]),
        `DELETE FROM reader_like WHERE username = ${username}`,
        ...likes.map((row, index) => preferenceRow(schema.readerLike, reader, row, index)),
        `DELETE FROM reader_dislike WHERE username = ${username}`,
        ...dislikes.map((row, index) => preferenceRow(schema.readerDislike, reader, row, index)),
        insert('settings_change', { via: 'restore', operation: 'settings.restore', subject: 'settings' }),
    ];
}

/**
 * The id a file gives a row of `table`, or none, for the database to give it the next, when another reader's row has it.
 * The reader's own rows are gone by the time this is asked.
 */
function freeId(table: string, id: number): { raw: string } {
    return { raw: `(SELECT ${literal(id)} WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE id = ${literal(id)}))` };
}

/** The statement that puts a row of the file in its list, every field in the column that keeps it. */
function preferenceRow(
    table: typeof schema.readerLike | typeof schema.readerDislike,
    reader: string,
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
    return insert(name, { id: freeId(name, id), username: reader, position, ...Object.fromEntries(kept) });
}

/** Whether the file says anything of the reader's about a feed, and does not only list it as one there is. */
function isSaid({ active, inactiveReason, stance }: Source): boolean {
    return active || inactiveReason !== null || stance !== 'normal';
}

/** The conflict clause that has a row already there, by `key`, take the new values of `columns`. */
function replacing(key: string, columns: readonly string[]): string {
    const set = columns.map((column) => `${column} = excluded.${column}`).join(', ');
    return `ON CONFLICT (${key}) DO UPDATE SET ${set}, updated_at = ${NOW_SQL.raw}`;
}
