import type { Settings } from '@news/shared';
import { asc, eq } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { readAbout } from './about';
import { feedsOf } from './feeds';

// A reader's settings are the sources and the preferences, each reader's their own. Everything that reads or changes
// them is in this folder, so that a route, the pipeline and any other way in call the same functions.

/** Every setting of `reader`: each source, the ones they do not follow included, and each list of preferences in its order. */
export async function readSettings(database: Orm, reader: string): Promise<Settings> {
    const { example, exclusion, interest, styleRule } = schema;
    const [sources, about, interests, exclusions, styleRules, examples] = await Promise.all([
        feedsOf(database, reader),
        readAbout(database, reader),
        database
            .select()
            .from(interest)
            .where(eq(interest.username, reader))
            .orderBy(asc(interest.position), asc(interest.id))
            .all(),
        database
            .select()
            .from(exclusion)
            .where(eq(exclusion.username, reader))
            .orderBy(asc(exclusion.position), asc(exclusion.id))
            .all(),
        database
            .select()
            .from(styleRule)
            .where(eq(styleRule.username, reader))
            .orderBy(asc(styleRule.position), asc(styleRule.id))
            .all(),
        database
            .select()
            .from(example)
            .where(eq(example.username, reader))
            .orderBy(asc(example.position), asc(example.id))
            .all(),
    ]);
    return {
        sources,
        about,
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
            kinds: row.kinds,
        })),
        exclusions: exclusions.map(({ id, name, description, kinds }) => ({ id, name, description, kinds })),
        styleRules: styleRules.map(({ id, body }) => ({ id, body })),
        examples: examples.map(({ id, title, verdict, note, itemId }) => ({ id, title, verdict, note, itemId })),
    };
}
