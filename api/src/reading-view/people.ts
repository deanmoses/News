import type { Person } from '@news/shared';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { type Orm, schema } from '../db';
import { Refused } from '../settings/changes';

// The other users, as one of them may know them. What a user closes is theirs alone but for one thing, and readers()
// is the only place that reads it: those who follow a user are told what that user has read. What they would not read is
// nobody else's to know, so nothing here may answer differently for it. Nor may anything here tell a user who follows
// anyone but themselves.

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
 * A function answering, for each of the items `ids`, which of those `username` follows have read it, by name. A story is
 * read as one, so reading any version of it counts for them all.
 */
export async function readers(
    database: Orm,
    username: string,
    ids: readonly string[],
): Promise<(id: string) => string[]> {
    const { itemState, storyItem, user, userFollow } = schema;
    const version = alias(storyItem, 'version');
    // One value however many there are, since D1 takes a hundred in a statement.
    const wanted = sql`json_each(${JSON.stringify(ids)}) wanted`;
    const versions = sql`(
        SELECT wanted.value
        UNION
        SELECT ${version.itemId} FROM ${storyItem} JOIN ${storyItem} version ON ${version.storyId} = ${storyItem.storyId}
        WHERE ${storyItem.itemId} = wanted.value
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
