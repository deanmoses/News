import {
    EXAMPLE_VERDICT,
    INTEREST_FED_BY,
    INTEREST_STRENGTH,
    INTEREST_WANTS,
    SOURCE_CADENCE,
    SOURCE_KIND,
    SOURCE_STANCE,
} from '@news/shared';
import * as valibot from 'valibot';
import { NOW_SQL, insert, literal } from './sql.ts';

// The sources and preferences are personal, so they are never in a migration or any committed file. They are two JSON
// files in private/, and this turns them into the statements that load them. Running it again replaces the preference
// rows with the files' and records a new version; sources are matched by feed, so their ids and items stay.

const TEXT = valibot.pipe(valibot.string(), valibot.trim(), valibot.nonEmpty());
const DAY = valibot.pipe(valibot.string(), valibot.isoDate());

/**
 * `private/feeds.json`: the source list, as `api/feeds.example.json` shows. It also holds the sources turned down, each
 * with why, so that the list is the record of what was tried. Any other key, such as the prototype's `group`, is not kept.
 */
export const FEEDS_FILE = valibot.array(
    valibot.object({
        name: TEXT,
        url: valibot.pipe(valibot.string(), valibot.url()),
        kind: SOURCE_KIND,
        /** How often it publishes; when in doubt, the slower. No default, so a new source gets a deliberate choice. */
        cadence: SOURCE_CADENCE,
        /** Why it is not collected. A feed with a reason is loaded inactive; take the key away to collect it. */
        inactive: valibot.optional(TEXT),
        /**
         * A podcast's id in Apple Podcasts, the number after `id` in its address there. Only to say it by hand: a run
         * finds the id of a podcast that has none, and the seed keeps an id the file does not give.
         */
        apple: valibot.optional(valibot.pipe(valibot.number(), valibot.integer(), valibot.minValue(1))),
    }),
);
export type FeedsFile = valibot.InferOutput<typeof FEEDS_FILE>;

/** `private/preferences.json`. Each list's order is the order the prompt gives it; `api/preferences.example.json` shows one. */
export const PREFERENCES_FILE = valibot.object({
    /** What this version of the preferences changed, in a line. */
    note: TEXT,
    /** Sources that are not `normal`, by name. */
    sourceStances: valibot.array(
        valibot.object({
            source: TEXT,
            stance: SOURCE_STANCE,
            note: valibot.optional(TEXT),
        }),
    ),
    interests: valibot.array(
        valibot.object({
            name: TEXT,
            description: TEXT,
            strength: INTEREST_STRENGTH,
            endsOn: valibot.optional(DAY),
            pageCap: valibot.optional(valibot.pipe(valibot.number(), valibot.integer(), valibot.minValue(1))),
            fedBy: valibot.optional(INTEREST_FED_BY, 'feeds'),
            wants: valibot.optional(INTEREST_WANTS, 'trickle'),
            note: valibot.optional(TEXT),
        }),
    ),
    exclusions: valibot.array(valibot.object({ name: TEXT, description: TEXT })),
    styleRules: valibot.array(TEXT),
    examples: valibot.array(
        valibot.object({
            title: TEXT,
            verdict: EXAMPLE_VERDICT,
            note: valibot.optional(TEXT),
        }),
    ),
});
export type PreferencesFile = valibot.InferOutput<typeof PREFERENCES_FILE>;

/**
 * The statements that make the database's sources and preferences match the two files, in the order to run them.
 * Throws when a stance names a source the feeds file lacks, or the file lists a feed twice.
 */
export function seedStatements(feeds: FeedsFile, preferences: PreferencesFile): string[] {
    const names = new Set(feeds.map((feed) => feed.name));
    if (new Set(feeds.map((feed) => feed.url)).size < feeds.length) {
        throw new Error('The feeds file lists a feed twice');
    }
    for (const { source } of preferences.sourceStances) {
        if (!names.has(source)) {
            throw new Error(`A stance names a source that is not in the feeds file: ${source}`);
        }
    }

    return [
        ...sourceStatements(feeds, preferences),
        'DELETE FROM interest',
        ...preferences.interests.map((row, index) =>
            insert('interest', {
                name: row.name,
                description: row.description,
                strength: row.strength,
                position: index,
                ends_on: row.endsOn ?? null,
                page_cap: row.pageCap ?? null,
                fed_by: row.fedBy,
                wants: row.wants,
                note: row.note ?? null,
            }),
        ),
        'DELETE FROM exclusion',
        ...preferences.exclusions.map((row, index) =>
            insert('exclusion', { name: row.name, description: row.description, position: index }),
        ),
        'DELETE FROM style_rule',
        ...preferences.styleRules.map((body, index) => insert('style_rule', { body, position: index })),
        'DELETE FROM example',
        ...preferences.examples.map((row, index) =>
            insert('example', { title: row.title, verdict: row.verdict, note: row.note ?? null, position: index }),
        ),
        insert('preferences_version', { note: preferences.note, snapshot: JSON.stringify(preferences) }),
    ];
}

/**
 * Adds or updates each source by feed, inactive with its reason when the file gives one, retires the ones the file no
 * longer lists, and sets every stance. A stance applies to every feed of its name.
 */
function sourceStatements(feeds: FeedsFile, preferences: PreferencesFile): string[] {
    const listed = feeds.map((feed) => literal(feed.url)).join(', ');
    return [
        ...feeds.map((feed) =>
            insert(
                'source',
                {
                    name: feed.name,
                    feed_url: feed.url,
                    kind: feed.kind,
                    cadence: feed.cadence,
                    active: feed.inactive === undefined,
                    inactive_reason: feed.inactive ?? null,
                    apple_podcasts_id: feed.apple ?? null,
                },
                `ON CONFLICT (feed_url) DO UPDATE SET name = excluded.name, kind = excluded.kind, cadence = excluded.cadence, active = excluded.active, inactive_reason = excluded.inactive_reason, apple_podcasts_id = CASE WHEN excluded.kind = 'listen' THEN coalesce(excluded.apple_podcasts_id, source.apple_podcasts_id) END, updated_at = ${NOW_SQL.raw}`,
            ),
        ),
        `UPDATE source SET active = 0, updated_at = ${NOW_SQL.raw} WHERE active = 1 AND feed_url NOT IN (${listed || 'NULL'})`,
        `UPDATE source SET stance = 'normal', stance_note = NULL, updated_at = ${NOW_SQL.raw} WHERE stance <> 'normal'`,
        ...preferences.sourceStances.map(
            ({ source, stance, note }) =>
                `UPDATE source SET stance = ${literal(stance)}, stance_note = ${literal(note ?? null)}, updated_at = ${NOW_SQL.raw} WHERE name = ${literal(source)}`,
        ),
    ];
}
