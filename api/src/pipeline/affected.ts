import { type SQL, and, count, desc, eq, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { holding } from '../reading-view/search';
import { scoreOf } from './scores';
import { namedBy } from './scoring';

// Which items a change to a like or a dislike bears on, so that only those are scored again. Choosing them is apart from
// scoring them, which takes ids however they were found: another way of looking has only this file to change.

/** What a change is about. */
export interface Change {
    /** Searches, each a few words that an item must hold all of: what the new wording should catch. */
    searches: readonly (readonly string[])[];
    /** Names of likes and dislikes: what matched one when it was scored. One renamed or removed since still counts. */
    matched: readonly string[];
}

interface Affected {
    id: string;
    title: string;
    source: string;
    score: number;
}

/** The condition, on `score`, that the item matched the like or dislike of this name. */
function matching(name: string): SQL {
    const { score } = schema;
    return sql`(EXISTS (SELECT 1 FROM json_each(${score.likes}) WHERE value = ${name}) OR EXISTS (SELECT 1 FROM json_each(${score.dislikes}) WHERE value = ${name}))`;
}

/**
 * The items `change` may bear on, the best scored first, as many as `limit`, with how many there are. Only one the
 * reading view could still show the user is among them, since the score of any other no longer matters.
 */
export async function affectedBy(
    database: Orm,
    username: string,
    { searches, matched }: Change,
    now: Date,
    limit: number,
): Promise<{ items: Affected[]; count: number }> {
    const { item, score, source } = schema;
    const bearing = or(...searches.map((words) => holding(words)), ...matched.map((name) => matching(name)));
    if (bearing === undefined) {
        return { items: [], count: 0 };
    }
    // Each is joined to the user's score of it, which says that it is theirs.
    const where = and(namedBy({ username, readingView: true }, now), bearing);
    const [items, counted] = await Promise.all([
        database
            .select({ id: item.id, title: item.title, source: source.name, score: score.score })
            .from(item)
            .innerJoin(source, eq(source.id, item.sourceId))
            .innerJoin(score, scoreOf(username))
            .where(where)
            .orderBy(desc(score.score), item.id)
            .limit(limit)
            .all(),
        database
            .select({ items: count() })
            .from(item)
            .innerJoin(source, eq(source.id, item.sourceId))
            .innerJoin(score, scoreOf(username))
            .where(where)
            .get(),
    ]);
    return { items, count: counted?.items ?? 0 };
}
