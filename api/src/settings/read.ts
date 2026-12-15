import type { Settings } from '@news/shared';
import type { Orm } from '../db';
import { readAbout } from './about';
import { feedsOf } from './feeds';
import { DISLIKES, LIKES } from './lists';

// A reader's settings are the sources and the preferences, each reader's their own. Everything that reads or changes
// them is in this folder, so that a route, the pipeline and any other way in call the same functions.

/** Every setting of `reader`: each source, the ones they do not follow included, and each list of preferences in its order. */
export async function readSettings(database: Orm, reader: string): Promise<Settings> {
    const [sources, about, likes, dislikes] = await Promise.all([
        feedsOf(database, reader),
        readAbout(database, reader),
        LIKES.rows(database, reader),
        DISLIKES.rows(database, reader),
    ]);
    return {
        sources,
        about,
        likes: likes.map(({ entry }) => entry),
        dislikes: dislikes.map(({ entry }) => entry),
    };
}
