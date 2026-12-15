import type { Moment } from '@news/shared';
import { and, desc, eq, gt } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import type { ScoringPreferences } from '../pipeline/prompt';
import { changesFor } from './changes';
import { readSettings } from './read';
import { scoringPreferences } from './scoring';

/** The note of a version no recorded change led to: a row changed in the database by hand. */
const UNRECORDED = 'Changed outside the app';

/** The latest version of the reader's preferences. */
async function latestVersion(
    database: Orm,
    reader: string,
): Promise<{ id: number; snapshot: string; createdAt: Moment } | undefined> {
    const { preferencesVersion } = schema;
    return database
        .select({
            id: preferencesVersion.id,
            snapshot: preferencesVersion.snapshot,
            createdAt: preferencesVersion.createdAt,
        })
        .from(preferencesVersion)
        .where(eq(preferencesVersion.username, reader))
        .orderBy(desc(preferencesVersion.id))
        .limit(1)
        .get();
}

/** What a new version changed, in a line: the operations recorded since the version before it. */
async function noteSince(database: Orm, reader: string, since: Moment | undefined): Promise<string> {
    const { settingsChange } = schema;
    const changes = await database
        .selectDistinct({ operation: settingsChange.operation })
        .from(settingsChange)
        .where(and(changesFor(reader), since === undefined ? undefined : gt(settingsChange.createdAt, since)))
        .all();
    return changes.length === 0 ? UNRECORDED : changes.map(({ operation }) => operation).join(', ');
}

/**
 * What the scorer is to be told for `reader`, with the version it is, which each score records. A version is written here and
 * nowhere else: when what the scorer is to be told differs from the latest version's snapshot, whatever changed it.
 * So a sitting's worth of edits is one version, a change that does not bear on scoring is none, and every version is
 * one that scored something. The daily run's scoring asks for it, and so does accepting a trial. Null when nothing is set and there has never been a version.
 */
export async function scoringVersion(
    database: Orm,
    reader: string,
): Promise<{ preferences: ScoringPreferences; versionId: number } | null> {
    const [settings, latest] = await Promise.all([readSettings(database, reader), latestVersion(database, reader)]);
    const preferences = scoringPreferences(settings);
    const snapshot = JSON.stringify(preferences);
    if (latest?.snapshot === snapshot) {
        return { preferences, versionId: latest.id };
    }
    if (
        latest === undefined &&
        Object.values(preferences).every((told: string | readonly unknown[]) => told.length === 0)
    ) {
        return null;
    }
    const [written] = await database
        .insert(schema.preferencesVersion)
        .values({ username: reader, note: await noteSince(database, reader, latest?.createdAt), snapshot })
        .returning({ id: schema.preferencesVersion.id });
    if (written === undefined) {
        throw new Error('The new preferences version was not stored');
    }
    return { preferences, versionId: written.id };
}
