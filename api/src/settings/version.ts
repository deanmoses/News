import { type SQL, desc, eq, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import type { ScoringPreferences } from '../pipeline/prompt';
import { changesFor } from './changes';
import { readSettings } from './read';
import type { Statement, Write } from './save';
import { scoringPreferences } from './scoring';

/** The note of a version no recorded change led to: a row changed in the database by hand. */
const UNRECORDED = 'Changed outside the app';

/** The user's latest version, `field` of it. */
function latest(username: string, field: 'id' | 'snapshot' | 'created_at'): SQL {
    return sql`(
        SELECT ${sql.identifier(field)} FROM preferences_version WHERE username = ${username} ORDER BY id DESC LIMIT 1
    )`;
}

/** The id of the user's latest version, for a statement stored after versionStatement() in its batch. */
export function latestVersionId(username: string): SQL<number> {
    return sql<number>`${latest(username, 'id')}`;
}

/**
 * What makes `preferences` the user's latest version, unless it is already. Its note is what it changed, in a line:
 * the operations recorded since the version before it. One statement, so that two at once write one version.
 */
export function versionStatement(write: Write, username: string, preferences: ScoringPreferences): Statement {
    const { settingsChange } = schema;
    const snapshot = JSON.stringify(preferences);
    // No operation's name has a comma in it.
    const operations = sql`(
        SELECT replace(group_concat(DISTINCT ${settingsChange.operation}), ',', ', ') FROM ${settingsChange}
        WHERE ${changesFor(username)} AND ${settingsChange.createdAt} > coalesce(${latest(username, 'created_at')}, '')
    )`;
    return write.insert(schema.preferencesVersion).select((from) =>
        from
            .select({
                id: sql<number>`NULL`.as('id'),
                username: sql<string>`${username}`.as('username'),
                note: sql<string>`coalesce(${operations}, ${UNRECORDED})`.as('note'),
                snapshot: sql<string>`${snapshot}`.as('snapshot'),
                createdAt: sql<string>`${schema.NOW}`.as('created_at'),
                updatedAt: sql<string>`${schema.NOW}`.as('updated_at'),
            })
            .from(sql`(SELECT 1)`)
            .where(sql`${latest(username, 'snapshot')} IS NOT ${snapshot}`),
    );
}

/**
 * What the scorer is to be told for `username`, with the version it is, which each score records. A version is written by
 * versionStatement() and nowhere else: when what the scorer is to be told differs from the latest version's snapshot,
 * whatever changed it. So a sitting's worth of edits is one version, a change that does not bear on scoring is none, and every version is
 * one that scored something. The daily run's scoring asks for it, and so does accepting a trial. One who has said
 * nothing has a version that says nothing, since the scorer judges for them too.
 */
export async function scoringVersion(
    database: Orm,
    username: string,
): Promise<{ preferences: ScoringPreferences; versionId: number }> {
    const preferences = scoringPreferences(await readSettings(database, username));
    const { preferencesVersion } = schema;
    const [, [version]] = await database.batch([
        versionStatement(database, username, preferences),
        database
            .select({ id: preferencesVersion.id })
            .from(preferencesVersion)
            .where(eq(preferencesVersion.username, username))
            .orderBy(desc(preferencesVersion.id))
            .limit(1),
    ]);
    if (version === undefined) {
        throw new Error('The new preferences version was not stored');
    }
    return { preferences, versionId: version.id };
}
