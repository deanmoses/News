import type { Settings } from '@news/shared';
import { asc } from 'drizzle-orm';
import { type Orm, schema } from '../db';

// The reader's settings are the sources and the preferences. Everything that reads or changes them is in this folder,
// so that a route, the pipeline and any other way in call the same functions. There is one reader's worth of rows today,
// so a read takes no reader yet; a change takes the reader it acts for.

/** Every setting: each source, the inactive ones included, and each list of preferences in its order. */
export async function readSettings(database: Orm): Promise<Settings> {
    const { example, exclusion, interest, source, styleRule } = schema;
    const [sources, interests, exclusions, styleRules, examples] = await Promise.all([
        database.select().from(source).orderBy(asc(source.id)).all(),
        database.select().from(interest).orderBy(asc(interest.position), asc(interest.id)).all(),
        database.select().from(exclusion).orderBy(asc(exclusion.position), asc(exclusion.id)).all(),
        database.select().from(styleRule).orderBy(asc(styleRule.position), asc(styleRule.id)).all(),
        database.select().from(example).orderBy(asc(example.position), asc(example.id)).all(),
    ]);
    return {
        sources: sources.map((row) => ({
            id: row.id,
            name: row.name,
            feedUrl: row.feedUrl,
            kind: row.kind,
            cadence: row.cadence,
            active: row.active,
            inactiveReason: row.inactiveReason,
            stance: row.stance,
            stanceNote: row.stanceNote,
            applePodcastsId: row.applePodcastsId,
        })),
        interests: interests.map((row) => ({
            id: row.id,
            name: row.name,
            description: row.description,
            strength: row.strength,
            endsOn: row.endsOn,
            pageCap: row.pageCap,
            fedBy: row.fedBy,
            wants: row.wants,
            note: row.note,
        })),
        exclusions: exclusions.map(({ id, name, description }) => ({ id, name, description })),
        styleRules: styleRules.map(({ id, body }) => ({ id, body })),
        examples: examples.map(({ id, title, verdict, note, itemId }) => ({ id, title, verdict, note, itemId })),
    };
}
