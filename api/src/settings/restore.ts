import type { Settings } from '@news/shared';
import { NOW_SQL, insert, literal } from '../seed/sql.ts';
import { scoringPreferences } from './scoring.ts';

// Restoring the settings from a backup: the one change to them that no operation makes, because it has to work on a
// database the Worker cannot serve yet. api/scripts/restore.ts runs these statements through Wrangler. The file is a
// settings backup (api/src/pipeline/backup.ts), which is what `GET /api/settings` answers; api/settings.example.json
// shows one.

/**
 * The statements that make the database's sources and preferences match `settings`, in the order to run them. Sources
 * are matched by feed, so their ids and items stay, and one the file does not list is turned off. The preference rows
 * are replaced, with the ids the file gives. An example keeps its item only if the database holds that item.
 *
 * Throws when the file lists a feed twice, or gives two feeds of one name different stances.
 */
export function restoreStatements(settings: Settings): string[] {
    const { sources, interests, exclusions, styleRules, examples } = settings;
    if (new Set(sources.map(({ feedUrl }) => feedUrl)).size < sources.length) {
        throw new Error('The file lists a feed twice');
    }
    const stances = new Map<string, string>();
    for (const { name, stance, stanceNote } of sources) {
        const said = JSON.stringify([stance, stanceNote]);
        if ((stances.get(name) ?? said) !== said) {
            throw new Error(`The file gives the feeds of one name different stances: ${name}`);
        }
        stances.set(name, said);
    }

    const listed = sources.map(({ feedUrl }) => literal(feedUrl)).join(', ');
    const kept = ['name', 'kind', 'cadence', 'active', 'inactive_reason', 'stance', 'stance_note', 'apple_podcasts_id'];
    return [
        ...sources.map((row) =>
            insert(
                'source',
                {
                    name: row.name,
                    feed_url: row.feedUrl,
                    kind: row.kind,
                    cadence: row.cadence,
                    active: row.active,
                    inactive_reason: row.inactiveReason,
                    stance: row.stance,
                    stance_note: row.stanceNote,
                    apple_podcasts_id: row.applePodcastsId,
                },
                `ON CONFLICT (feed_url) DO UPDATE SET ${kept.map((column) => `${column} = excluded.${column}`).join(', ')}, updated_at = ${NOW_SQL.raw}`,
            ),
        ),
        `UPDATE source SET active = 0, stance = 'normal', stance_note = NULL, updated_at = ${NOW_SQL.raw} WHERE (active = 1 OR stance <> 'normal') AND feed_url NOT IN (${listed || 'NULL'})`,
        'DELETE FROM interest',
        ...interests.map((row, index) =>
            insert('interest', {
                id: row.id,
                name: row.name,
                description: row.description,
                strength: row.strength,
                position: index,
                ends_on: row.endsOn,
                page_cap: row.pageCap,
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
        insert('preferences_version', {
            note: 'Restored from a backup',
            snapshot: JSON.stringify(scoringPreferences(settings)),
        }),
    ];
}
