import type { Settings } from '@news/shared';
import { asc } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { feedsOf } from './feeds';

// The reader's settings are the sources and the preferences. Everything that reads or changes them is in this folder,
// so that a route, the pipeline and any other way in call the same functions. A reader's
// sources are theirs; there is one reader's worth of preferences today, which every reader is answered.

/** Every setting of `reader`: each source, the ones they do not follow included, and each list of preferences in its order. */
export async function readSettings(database: Orm, reader: string): Promise<Settings> {
    const { example, exclusion, interest, styleRule } = schema;
    const [sources, interests, exclusions, styleRules, examples] = await Promise.all([
        feedsOf(database, reader),
        database.select().from(interest).orderBy(asc(interest.position), asc(interest.id)).all(),
        database.select().from(exclusion).orderBy(asc(exclusion.position), asc(exclusion.id)).all(),
        database.select().from(styleRule).orderBy(asc(styleRule.position), asc(styleRule.id)).all(),
        database.select().from(example).orderBy(asc(example.position), asc(example.id)).all(),
    ]);
    return {
        sources,
        interests: interests.map((row) => ({
            id: row.id,
            name: row.name,
            description: row.description,
            strength: row.strength,
            endsOn: row.endsOn,
            itemCap: row.itemCap,
            fedBy: row.fedBy,
            wants: row.wants,
            note: row.note,
        })),
        exclusions: exclusions.map(({ id, name, description }) => ({ id, name, description })),
        styleRules: styleRules.map(({ id, body }) => ({ id, body })),
        examples: examples.map(({ id, title, verdict, note, itemId }) => ({ id, title, verdict, note, itemId })),
    };
}
