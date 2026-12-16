import { SOURCE_CADENCE } from '@news/shared';
import { type SQL, and, eq, exists, isNotNull, isNull, max, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { seenSince } from './cut';

// Whose an item is. Items and the feeds that bring them are everyone's; an item is a user's once it has been scored
// for them. The daily run scores for each user what the feeds they follow carry, and that score stays theirs when they
// stop following the feed. So a list that joins an item to its score by scoreOf() holds what is the user's and no more.

/** The condition that joins `score` to `item`: `username`'s score of it. Every query of a user's scores joins by this. */
export function scoreOf(username: string): SQL | undefined {
    const { item, score } = schema;
    return and(eq(score.itemId, item.id), eq(score.username, username));
}

/** Whether `username` follows a feed that carries the item a query is at: the one that brought it in, or another. */
function isFromFollowed(database: Orm, username: string): SQL {
    const { follow, item, itemAlsoIn } = schema;
    const carries = or(
        eq(follow.sourceId, item.sourceId),
        exists(
            database
                .select({ itemId: itemAlsoIn.itemId })
                .from(itemAlsoIn)
                .where(and(eq(itemAlsoIn.itemId, item.id), eq(itemAlsoIn.sourceId, follow.sourceId))),
        ),
    );
    return exists(
        database
            .select({ sourceId: follow.sourceId })
            .from(follow)
            .where(and(eq(follow.username, username), eq(follow.active, true), carries)),
    );
}

/** Whether the item a query is at, joined to its source, is young enough to make the cut at `now`, whatever it scores. */
export function isYoung(now: Date): SQL {
    const { item, source } = schema;
    const since = Object.fromEntries(SOURCE_CADENCE.options.map((cadence) => [cadence, seenSince(now, cadence)]));
    // One value for them all, since D1 takes a hundred in a statement and a search for what a change affects has many.
    return sql`${item.createdAt} >= json_extract(${JSON.stringify(since)}, '$.' || ${source.cadence})`;
}

/**
 * Whether the item a query is at waits to be scored for `username`: one that a feed they follow carries, that has no score
 * of theirs and is young enough to make the cut. So one who comes to follow a feed is given what it has that could still
 * be shown, and not its archive. The query joins the item to its source and to their score.
 */
export function isWaiting(database: Orm, username: string, now: Date): SQL | undefined {
    return and(isNull(schema.score.itemId), isFromFollowed(database, username), isYoung(now));
}

/** Whether the item a query is at is `username`'s or waits to be. The query joins what isWaiting() needs. */
export function isTheirs(database: Orm, username: string, now: Date): SQL | undefined {
    return or(isNotNull(schema.score.itemId), isWaiting(database, username, now));
}

/** The best score that anyone who may log in has for each item, for what is done once for everyone. */
export function bestScores(database: Orm) {
    const { score, user } = schema;
    return database
        .select({ itemId: score.itemId, score: max(score.score).mapWith(Number).as('best_score') })
        .from(score)
        .innerJoin(user, eq(user.username, score.username))
        .where(isNull(user.removedAt))
        .groupBy(score.itemId)
        .as('best');
}
