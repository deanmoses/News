import { SOURCE_CADENCE } from '@news/shared';
import { type SQL, and, eq, exists, gte, isNotNull, isNull, max, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { isReadByFollowed, isRecentlyRead } from '../reading-view/people';
import { CUT, seenSince } from './cut';
import { LOWER_RANKED } from './score';

// Whose an item is. Items and the feeds that bring them are everyone's; an item is a user's once it has been scored
// for them. A user's run scores for them what the feeds they follow carry, and that score stays theirs when they
// stop following the feed. It also scores what those they follow have read lately, which is theirs only while one of
// those has read it or once they have closed it. So a list that joins an item to its score by scoreOf() holds what is
// the user's and no more.

/**
 * The condition that joins `score` to `item`: `username`'s score of it, if the item is theirs. Every query of a user's
 * scores joins by this.
 */
export function scoreOf(username: string): SQL | undefined {
    const { item, score } = schema;
    // By the score's own user, which is the same one, since D1 takes a hundred values in a statement.
    const isClosed = sql`EXISTS (
        SELECT 1 FROM item_state closed WHERE closed.item_id = ${item.id} AND closed.username = ${score.username}
    )`;
    return and(
        eq(score.itemId, item.id),
        eq(score.username, username),
        or(sql`${score.throughPeople} = 0`, isClosed, isReadByFollowed(score.username)),
    );
}

/** Whether `username` follows a feed that carries the item a query is at: the one that brought it in, or another. */
function isFromFollowed(database: Pick<Orm, 'select'>, username: string): SQL {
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

/** Whether no feed that `username` follows carries the item `itemId`, so that they have it through people alone. */
export function isThroughPeople(database: Pick<Orm, 'select'>, username: string, itemId: SQL | string): SQL<boolean> {
    return sql<boolean>`NOT EXISTS (
        SELECT 1 FROM item WHERE ${schema.item.id} = ${itemId} AND ${isFromFollowed(database, username)}
    )`;
}

/**
 * Makes `username`'s own, for good, what they had through people alone and a feed they have come to follow carries.
 */
export async function keepFollowed(database: Orm, username: string): Promise<void> {
    const { item, score } = schema;
    await database
        .update(score)
        .set({ throughPeople: false })
        .where(
            and(
                eq(score.username, username),
                eq(score.throughPeople, true),
                // Asked of each score that is left, not IN a list, which would be worked out for every item there is.
                exists(
                    database
                        .select({ id: item.id })
                        .from(item)
                        .where(and(eq(item.id, score.itemId), isFromFollowed(database, username))),
                ),
            ),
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
 * of theirs and is young enough to make the cut, or one that someone they follow read lately. So one who comes to follow a feed is given what it has that could still
 * be shown, and not its archive. The query joins the item to its source and to their score.
 */
export function isWaiting(database: Orm, username: string, now: Date): SQL | undefined {
    return and(
        isNull(schema.score.itemId),
        or(and(isFromFollowed(database, username), isYoung(now)), isRecentlyRead(username, now)),
    );
}

/**
 * Whether the item a query is at, joined to `username`'s score of it, is one the tabs have held: it made the cut, or
 * someone they follow read it lately and it matched no dislike, as isShared() in api/src/reading-view/standing.ts says.
 */
export function isShownTo(username: string, now: Date): SQL | undefined {
    const { score } = schema;
    return or(gte(score.score, CUT), and(eq(score.category, LOWER_RANKED), isRecentlyRead(username, now)));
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
