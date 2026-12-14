import { asc, max, ne } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import type { ScoringPreferences } from './prompt';

/**
 * The reader's preferences as the scoring prompt takes them, with the version they are, which each score records. Null
 * when no preferences have been loaded.
 */
export async function readPreferences(
    database: Orm,
): Promise<{ preferences: ScoringPreferences; versionId: number } | null> {
    const { example, exclusion, interest, preferencesVersion, source, styleRule } = schema;
    const [version, stances, interests, exclusions, styleRules, examples] = await Promise.all([
        database
            .select({ id: max(preferencesVersion.id) })
            .from(preferencesVersion)
            .get(),
        database
            .select({ source: source.name, stance: source.stance, note: source.stanceNote })
            .from(source)
            .where(ne(source.stance, 'normal'))
            .orderBy(asc(source.id))
            .all(),
        database.select().from(interest).orderBy(asc(interest.position), asc(interest.id)).all(),
        database.select().from(exclusion).orderBy(asc(exclusion.position), asc(exclusion.id)).all(),
        database.select().from(styleRule).orderBy(asc(styleRule.position), asc(styleRule.id)).all(),
        database.select().from(example).orderBy(asc(example.position), asc(example.id)).all(),
    ]);
    const versionId = version?.id ?? null;
    if (versionId === null) {
        return null;
    }
    // A stance is the same on every feed of a name, and the prompt says it once.
    const stanceByName = new Map(stances.map((row) => [row.source, row]));
    return {
        versionId,
        preferences: {
            sourceStances: [...stanceByName.values()].map(({ note, ...row }) => ({ ...row, note: note ?? undefined })),
            interests: interests.map((row) => ({
                name: row.name,
                description: row.description,
                strength: row.strength,
                endsOn: row.endsOn ?? undefined,
                pageCap: row.pageCap ?? undefined,
            })),
            exclusions: exclusions.map(({ name, description }) => ({ name, description })),
            styleRules: styleRules.map(({ body }) => body),
            examples: examples.map(({ title, verdict, note }) => ({ title, verdict, note: note ?? undefined })),
        },
    };
}
