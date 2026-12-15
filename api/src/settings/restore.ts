import type { Settings, Source } from '@news/shared';
import { NOW_SQL, insert, literal } from '../seed/sql.ts';

// Restoring the settings from a backup: the one change to them that no operation makes, because it has to work on a
// database the Worker cannot serve yet. api/scripts/restore.ts runs these statements through Wrangler. The file is a
// settings backup (api/src/pipeline/backup.ts), which is what `GET /api/settings` answers; api/settings.example.json
// shows one.

/**
 * The statements that make the database's feeds, and `reader`'s settings, match `settings`, in the order to run them.
 * Feeds are matched by address, so their ids and items stay, and one the file does not list is one the reader no longer
 * follows; what other readers follow is left alone. The preference rows are replaced, with the ids the file gives. An
 * example keeps its item only if the database holds that item. The restore is recorded as one change.
 *
 * Throws when the file lists a feed twice. `reader` has to be a user already.
 */
export function restoreStatements(reader: string, settings: Settings): string[] {
    const { sources, interests, exclusions, styleRules, examples } = settings;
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
        `UPDATE follow SET active = 0, inactive_reason = NULL, stance = 'normal', stance_note = NULL, updated_at = ${NOW_SQL.raw} WHERE username = ${username}`,
        ...sources.filter(isSaid).map((row) =>
            insert(
                'follow',
                {
                    username: reader,
                    source_id: { raw: `(SELECT id FROM source WHERE feed_url = ${literal(row.feedUrl)})` },
                    active: row.active,
                    inactive_reason: row.inactiveReason,
                    stance: row.stance,
                    stance_note: row.stanceNote,
                },
                replacing('username, source_id', ['active', 'inactive_reason', 'stance', 'stance_note']),
            ),
        ),
        'DELETE FROM interest',
        ...interests.map((row, index) =>
            insert('interest', {
                id: row.id,
                name: row.name,
                description: row.description,
                strength: row.strength,
                position: index,
                ends_on: row.endsOn,
                item_cap: row.itemCap,
                fed_by: row.fedBy,
                wants: row.wants,
                note: row.note,
            }),
        ),
        'DELETE FROM exclusion',
        ...exclusions.map((row, index) =>
            insert('exclusion', { id: row.id, name: row.name, description: row.description, position: index }),
        ),
        'DELETE FROM style_rule',
        ...styleRules.map((row, index) => insert('style_rule', { id: row.id, body: row.body, position: index })),
        'DELETE FROM example',
        ...examples.map((row, index) =>
            insert('example', {
                id: row.id,
                title: row.title,
                verdict: row.verdict,
                note: row.note,
                item_id:
                    row.itemId === null ? null : { raw: `(SELECT id FROM item WHERE id = ${literal(row.itemId)})` },
                position: index,
            }),
        ),
        insert('settings_change', { via: 'restore', operation: 'settings.restore', subject: 'settings' }),
    ];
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
