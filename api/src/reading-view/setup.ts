import type { ReadingView } from '@news/shared';
import { and, eq } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { dislikeNames } from './left-out';
import { followedPeople } from './people';

/**
 * What `username` has yet to do to be set up, and the names of their dislikes in their order: all that the reading view
 * asks of what they follow and have said, in one call. A new user follows nothing and nobody, and has no preferences.
 */
export async function readSaid(
    database: Orm,
    username: string,
): Promise<{ setup: ReadingView['setup']; dislikes: string[] }> {
    const { aboutUser, follow, userLike } = schema;
    const [sources, people, about, likes, dislikes] = await database.batch([
        database
            .select({ id: follow.sourceId })
            .from(follow)
            .where(and(eq(follow.username, username), eq(follow.active, true)))
            .limit(1),
        followedPeople(database, username).limit(1),
        database.select({ username: aboutUser.username }).from(aboutUser).where(eq(aboutUser.username, username)),
        database.select({ id: userLike.id }).from(userLike).where(eq(userLike.username, username)).limit(1),
        dislikeNames(database, username),
    ]);
    const hasSaid = about.length > 0 || likes.length > 0 || dislikes.length > 0;
    const isFollowing = sources.length > 0 || people.length > 0;
    const unsaid = hasSaid ? null : 'preferences';
    return { setup: isFollowing ? unsaid : 'sources', dislikes: dislikes.map(({ name }) => name) };
}
