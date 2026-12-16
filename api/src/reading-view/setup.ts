import type { ReadingView } from '@news/shared';
import { and, eq } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { readAbout } from '../settings/about';
import { followedPeople } from './people';

/** What `username` has yet to do to be set up. A new one follows nothing and nobody, and has no preferences. */
export async function setupOf(database: Orm, username: string): Promise<ReadingView['setup']> {
    const { userDislike, follow, userLike } = schema;
    const [followed, people, about, like, dislike] = await Promise.all([
        database
            .select({ id: follow.sourceId })
            .from(follow)
            .where(and(eq(follow.username, username), eq(follow.active, true)))
            .limit(1)
            .get(),
        followedPeople(database, username),
        readAbout(database, username),
        database.select({ id: userLike.id }).from(userLike).where(eq(userLike.username, username)).limit(1).get(),
        database
            .select({ id: userDislike.id })
            .from(userDislike)
            .where(eq(userDislike.username, username))
            .limit(1)
            .get(),
    ]);
    if (followed === undefined && people.length === 0) {
        return 'sources';
    }
    return about === null && like === undefined && dislike === undefined ? 'preferences' : null;
}
