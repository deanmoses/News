import type { Moment } from '@news/shared';
import { and, desc, eq, gt } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import type { ScoringPreferences } from '../pipeline/prompt';
import { changesFor } from './changes';
import { readSettings } from './read';
import { scoringPreferences } from './scoring';

/** The note of a version no recorded change led to: a row changed in the database by hand. */
const UNRECORDED = 'Changed outside the app';

/** The latest version of the user's preferences. */
async function latestVersion(
    database: Orm,
    username: string,
): Promise<{ id: number; snapshot: string; createdAt: Moment } | undefined> {
    const { preferencesVersion } = schema;
    return database
        .select({
            id: preferencesVersion.id,
            snapshot: preferencesVersion.snapshot,
            createdAt: preferencesVersion.createdAt,
        })
        .from(preferencesVersion)
        .where(eq(preferencesVersion.username, username))
        .orderBy(desc(preferencesVersion.id))
        .limit(1)
        .get();
}

/** What a new version changed, in a line: the operations recorded since the version before it. */
async function noteSince(database: Orm, username: string, since: Moment | undefined): Promise<string> {
    const { settingsChange } = schema;
    const changes = await database
        .selectDistinct({ operation: settingsChange.operation })
        .from(settingsChange)
        .where(and(changesFor(username), since === undefined ? undefined : gt(settingsChange.createdAt, since)))
        .all();
    return changes.length === 0 ? UNRECORDED : changes.map(({ operation }) => operation).join(', ');
}

/**
 * What the scorer is to be told for `username`, with the version it is, which each score records. A version is written here and
 * nowhere else: when what the scorer is to be told differs from the latest version's snapshot, whatever changed it.
 * So a sitting's worth of edits is one version, a change that does not bear on scoring is none, and every version is
 * one that scored something. The daily run's scoring asks for it, and so does accepting a trial. One who has said
 * nothing has a version that says nothing, since the scorer judges for them too.
 */
export async function scoringVersion(
    database: Orm,
    username: string,
): Promise<{ preferences: ScoringPreferences; versionId: number }> {
    const [settings, latest] = await Promise.all([readSettings(database, username), latestVersion(database, username)]);
    const preferences = scoringPreferences(settings);
    const snapshot = JSON.stringify(preferences);
    if (latest?.snapshot === snapshot) {
        return { preferences, versionId: latest.id };
    }
    const [written] = await database
        .insert(schema.preferencesVersion)
        .values({ username, note: await noteSince(database, username, latest?.createdAt), snapshot })
        .returning({ id: schema.preferencesVersion.id });
    if (written === undefined) {
        throw new Error('The new preferences version was not stored');
    }
    return { preferences, versionId: written.id };
}
