import { type Moment, type Person, momentOf } from '@news/shared';
import { type AnyColumn, type SQL, and, eq, isNull, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import * as valibot from 'valibot';
import { type Orm, schema } from '../db';
import { Refused } from '../settings/changes';

// The other users, as one of them may know them. What a user closes is theirs alone but for one thing, and this file is
// the only place that reads it: what a user has read. Everyone here is told of it on the page of what we are reading, and
// in the reading view those who follow them are, and are given it.
// What they would not read is nobody else's to know, so nothing here may answer differently for it. Nor may anything
// here tell a user who follows anyone but themselves.

/** What someone read comes into their followers' reading views for this long, */
const RECENT_MS = 7 * 24 * 60 * 60 * 1000;
/** or while it is among the last this many times they said they had read something, if that is longer. */
const RECENT_TIMES = 10;

/** Everyone else who may log in, by name, with whom `username` follows and who follows them. */
export async function readPeople(database: Orm, username: string): Promise<Person[]> {
    const { user, userFollow } = schema;
    const theirs = alias(userFollow, 'theirs');
    const rows = await database
        .select({ username: user.username, followed: userFollow.followed, follower: theirs.username })
        .from(user)
        .leftJoin(userFollow, and(eq(userFollow.username, username), eq(userFollow.followed, user.username)))
        .leftJoin(theirs, and(eq(theirs.username, user.username), eq(theirs.followed, username)))
        .where(and(ne(user.username, username), isNull(user.removedAt)))
        .orderBy(user.username)
        .all();
    return rows.map((row) => ({
        username: row.username,
        following: row.followed !== null,
        followsYou: row.follower !== null,
    }));
}

/** When `username` followed each of the people they follow. */
export async function followedPeople(database: Orm, username: string): Promise<{ at: Moment }[]> {
    const { user, userFollow } = schema;
    return database
        .select({ at: userFollow.createdAt })
        .from(userFollow)
        .innerJoin(user, and(eq(user.username, userFollow.followed), isNull(user.removedAt)))
        .where(eq(userFollow.username, username))
        .all();
}

/**
 * Has `username` follow the user called `name`, in any capitals, or stop, and answers that user as they now stand. Doing
 * what is already so changes nothing.
 */
export async function setFollowingPerson(
    database: Orm,
    username: string,
    name: string,
    following: boolean,
): Promise<Person> {
    const { userFollow } = schema;
    const followed = name.trim().toLowerCase();
    if (followed === username) {
        throw new Refused(400, 'You cannot follow yourself');
    }
    const people = await readPeople(database, username);
    const person = people.find((each) => each.username === followed);
    if (person === undefined) {
        throw new Refused(404, 'Nobody here has that name');
    }
    await (following
        ? database.insert(userFollow).values({ username, followed }).onConflictDoNothing()
        : database.delete(userFollow).where(and(eq(userFollow.username, username), eq(userFollow.followed, followed))));
    return { ...person, following };
}

/**
 * A function answering, for each of the items `ids`, which of those `username` follows have read it, by name. A cluster is
 * read as one, so reading any version of it counts for them all.
 */
export async function readers(
    database: Orm,
    username: string,
    ids: readonly string[],
): Promise<(id: string) => string[]> {
    const { itemState, clusterItem, user, userFollow } = schema;
    const version = alias(clusterItem, 'version');
    // One value however many there are, since D1 takes a hundred in a statement.
    const wanted = sql`json_each(${JSON.stringify(ids)}) wanted`;
    const versions = sql`(
        SELECT wanted.value
        UNION
        SELECT ${version.itemId} FROM ${clusterItem} JOIN ${clusterItem} version ON ${version.clusterId} = ${clusterItem.clusterId}
        WHERE ${clusterItem.itemId} = wanted.value
    )`;
    const rows = await database
        .selectDistinct({ id: sql<string>`wanted.value`, reader: userFollow.followed })
        .from(userFollow)
        .innerJoin(user, and(eq(user.username, userFollow.followed), isNull(user.removedAt)))
        .innerJoin(wanted, sql`true`)
        .innerJoin(
            itemState,
            and(
                eq(itemState.username, userFollow.followed),
                eq(itemState.state, 'read'),
                sql`${itemState.itemId} IN ${versions}`,
            ),
        )
        .where(eq(userFollow.username, username))
        .orderBy(userFollow.followed)
        .all();
    const byId = Map.groupBy(rows, (row) => row.id);
    return (id) => (byId.get(id) ?? []).map((row) => row.reader);
}

/** The reads, as rows of `item_id` and `reader`, of those whom `username` follows and who may still log in. */
function readsOfFollowed(username: string | AnyColumn): SQL {
    return sql`(
        SELECT theirs.item_id, theirs.username AS reader, theirs.updated_at FROM user_follow following
        JOIN user reader ON reader.username = following.followed AND reader.removed_at IS NULL
        JOIN item_state theirs ON theirs.username = following.followed AND theirs.state = 'read'
        WHERE following.username = ${username}
    )`;
}

/** Those of readsOfFollowed() that are recent at `now`. The versions of a cluster are read at one time, and count once. */
function recentReads(username: string, now: Date): SQL {
    return sql`(
        SELECT item_id, reader FROM (
            SELECT *, dense_rank() OVER (PARTITION BY reader ORDER BY updated_at DESC) AS place
            FROM ${readsOfFollowed(username)}
        ) WHERE place <= ${sql.raw(String(RECENT_TIMES))} OR updated_at >= ${momentOf(new Date(now.getTime() - RECENT_MS))}
    )`;
}

/** Whether someone `username` follows has read the item a query is at, however long ago. */
export function isReadByFollowed(username: string | AnyColumn): SQL {
    return sql`EXISTS (SELECT 1 FROM ${readsOfFollowed(username)} read WHERE read.item_id = ${schema.item.id})`;
}

/** Whether someone `username` follows has read the item a query is at lately. */
export function isRecentlyRead(username: string, now: Date): SQL {
    return sql`${schema.item.id} IN (SELECT item_id FROM ${recentReads(username, now)})`;
}

/** `reads`, rows of `item_id` and `reader`, as rows of `id` and `reader` with every version of each cluster read. */
function ofEveryVersion(reads: SQL): SQL {
    return sql`(
        SELECT DISTINCT coalesce(version.item_id, read.item_id) AS id, read.reader AS reader
        FROM ${reads} read
        LEFT JOIN story_item own ON own.item_id = read.item_id
        LEFT JOIN story_item version ON version.story_id = own.story_id
    )`;
}

/** An item and one of those who read it. */
interface ReadBy {
    id: string;
    reader: string;
}

/** The names of those who read each item, by its id. */
function namesById(reads: readonly ReadBy[]): Map<string, string[]> {
    return new Map(
        [...Map.groupBy(reads, ({ id }) => id)].map(([id, those]) => [id, those.map(({ reader }) => reader)]),
    );
}

/**
 * Everything that those `username` follows have read lately, by the item's id: the names of those who read it. Every
 * version of a cluster they read is there.
 */
export async function recentlyRead(database: Orm, username: string, now: Date): Promise<Map<string, string[]>> {
    return namesById(
        await database.all<ReadBy>(
            sql`SELECT id, reader FROM ${ofEveryVersion(recentReads(username, now))} ORDER BY reader`,
        ),
    );
}

/** Whether recentlyRead() holds the item a query is at. */
export function isInRecentlyRead(username: string, now: Date): SQL {
    return sql`${schema.item.id} IN (SELECT id FROM ${ofEveryVersion(recentReads(username, now))})`;
}

/**
 * Who, of those `username` follows, has read each item that `where` holds for, or another version of its cluster, however
 * long ago: what readers() answers, for items not yet known by id.
 */
export async function readersWhere(
    database: Orm,
    username: string,
    where: SQL | undefined,
): Promise<Map<string, string[]>> {
    const { item } = schema;
    return namesById(
        await database.all<ReadBy>(sql`
            SELECT by_version.id AS id, by_version.reader AS reader
            FROM ${ofEveryVersion(readsOfFollowed(username))} by_version
            JOIN ${item} ON ${item.id} = by_version.id
            WHERE ${where}
            ORDER BY reader
        `),
    );
}

/** Something read here: an item, or a cluster as one. */
export interface Read {
    /** The versions of it that someone read, which is the one item when it is no cluster. */
    ids: string[];
    /** The cluster it is; null for an item in none. */
    clusterId: number | null;
    /** Everyone who read it, by name. */
    readers: string[];
}

/**
 * What everyone who may log in has read, of the items that `where` holds for: `limit` of them from the one at `from` on,
 * the one that anyone marked latest first.
 */
export async function readHere(database: Orm, where: SQL, from: number, limit: number): Promise<Read[]> {
    const { item, itemState, source, clusterItem, user } = schema;
    const thing = sql`coalesce(${clusterItem.clusterId}, ${itemState.itemId})`;
    const rows = await database
        .select({
            ids: sql<string>`json_group_array(DISTINCT ${itemState.itemId})`,
            clusterId: clusterItem.clusterId,
            readers: sql<string>`json_group_array(DISTINCT ${itemState.username})`,
        })
        .from(itemState)
        .innerJoin(user, and(eq(user.username, itemState.username), isNull(user.removedAt)))
        .innerJoin(item, eq(item.id, itemState.itemId))
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(clusterItem, eq(clusterItem.itemId, itemState.itemId))
        .where(and(eq(itemState.state, 'read'), where))
        .groupBy(thing)
        .orderBy(sql`max(${itemState.updatedAt}) DESC`, thing)
        .limit(limit)
        .offset(from)
        .all();
    const names = (list: string): string[] => valibot.parse(NAMES, JSON.parse(list)).toSorted();
    return rows.map(({ ids, clusterId, readers: who }) => ({ ids: names(ids), clusterId, readers: names(who) }));
}

const NAMES = valibot.array(valibot.string());
