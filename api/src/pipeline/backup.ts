import { asc, desc, eq, isNotNull, or } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, orm, schema } from '../db';
import { FEEDS_FILE, type FeedsFile, PREFERENCES_FILE, type PreferencesFile } from '../seed/preferences';

// The sources and preferences are the one part of the database nothing can rebuild, and D1 keeps its history only 30
// days. So each run copies them to the BACKUP bucket in the seed's own two formats, where they are kept for good and
// load back with `npm run db:seed`. Only a change is written, so history/ holds one entry per edit, not one per day.
//
//   latest/feeds.json, latest/preferences.json            what the rows are now
//   history/<time>/feeds.json, history/<time>/preferences.json   each state they have been in, from its first run

/** The sources and preferences as `private/feeds.json` and `private/preferences.json` hold them. */
export interface Settings {
    feeds: FeedsFile;
    preferences: PreferencesFile;
}

/**
 * The database's sources and preferences in the seed's formats, so that seeding with them gives back the same rows.
 * Null before any preferences have been loaded. What the files cannot say is left out: a source retired without a
 * reason, which the seed would retire again by its absence, and the item an example links to.
 */
export async function exportSettings(database: Orm): Promise<Settings | null> {
    const { example, exclusion, interest, preferencesVersion, source, styleRule } = schema;
    const [version, sources, interests, exclusions, styleRules, examples] = await Promise.all([
        database
            .select({ note: preferencesVersion.note })
            .from(preferencesVersion)
            .orderBy(desc(preferencesVersion.id))
            .get(),
        database
            .select()
            .from(source)
            .where(or(eq(source.active, true), isNotNull(source.inactiveReason)))
            .orderBy(asc(source.id))
            .all(),
        database.select().from(interest).orderBy(asc(interest.position), asc(interest.id)).all(),
        database.select().from(exclusion).orderBy(asc(exclusion.position), asc(exclusion.id)).all(),
        database.select().from(styleRule).orderBy(asc(styleRule.position), asc(styleRule.id)).all(),
        database.select().from(example).orderBy(asc(example.position), asc(example.id)).all(),
    ]);
    if (version === undefined) {
        return null;
    }
    // A stance is the same on every feed of a name, and the file says it once.
    const stances = new Map(
        sources
            .filter((row) => row.stance !== 'normal')
            .map((row) => [
                row.name,
                { source: row.name, stance: row.stance, ...(row.stanceNote === null ? {} : { note: row.stanceNote }) },
            ]),
    );
    // Parsed, so a backup that the seed would refuse fails the run instead of being kept.
    return {
        feeds: valibot.parse(
            FEEDS_FILE,
            sources.map((row) => ({
                name: row.name,
                url: row.feedUrl,
                kind: row.kind,
                cadence: row.cadence,
                ...(row.inactiveReason === null ? {} : { inactive: row.inactiveReason }),
                ...(row.applePodcastsId === null ? {} : { apple: row.applePodcastsId }),
            })),
        ),
        preferences: valibot.parse(PREFERENCES_FILE, {
            note: version.note,
            sourceStances: [...stances.values()],
            interests: interests.map((row) => ({
                name: row.name,
                description: row.description,
                strength: row.strength,
                ...(row.endsOn === null ? {} : { endsOn: row.endsOn }),
                ...(row.pageCap === null ? {} : { pageCap: row.pageCap }),
                fedBy: row.fedBy,
                wants: row.wants,
                ...(row.note === null ? {} : { note: row.note }),
            })),
            exclusions: exclusions.map(({ name, description }) => ({ name, description })),
            styleRules: styleRules.map(({ body }) => body),
            examples: examples.map((row) => ({
                title: row.title,
                verdict: row.verdict,
                ...(row.note === null ? {} : { note: row.note }),
            })),
        }),
    };
}

/** A file's text as the example files are written. */
function fileText(value: unknown): string {
    return `${JSON.stringify(value, null, 4)}\n`;
}

/** What the backup did: the time of the history entry it wrote, or null when nothing had changed or nothing is loaded. */
export interface BackupOutcome {
    settingsBackedUp: string | null;
}

/** Copies the sources and preferences to the BACKUP bucket if they differ from the latest copy there. */
export async function backUpSettings(env: Env, now: Date): Promise<BackupOutcome> {
    const settings = await exportSettings(orm(env.DB));
    if (settings === null) {
        return { settingsBackedUp: null };
    }
    const files = { 'feeds.json': fileText(settings.feeds), 'preferences.json': fileText(settings.preferences) };
    const latest = await Promise.all(
        Object.keys(files).map(async (name) => (await env.BACKUP.get(`latest/${name}`))?.text()),
    );
    if (Object.values(files).every((text, index) => text === latest[index])) {
        return { settingsBackedUp: null };
    }
    const time = now.toISOString();
    const options = { httpMetadata: { contentType: 'application/json' } };
    // History first, so a failure between the two leaves latest/ behind and the next run writes the entry again.
    await Promise.all(
        Object.entries(files).map(async ([name, text]) => env.BACKUP.put(`history/${time}/${name}`, text, options)),
    );
    await Promise.all(
        Object.entries(files).map(async ([name, text]) => env.BACKUP.put(`latest/${name}`, text, options)),
    );
    return { settingsBackedUp: time };
}
