import { type Day, type ItemState, type Moment, momentOf, READING_VIEW, type ReadingView } from '@news/shared';
import { env } from 'cloudflare:workers';
import * as valibot from 'valibot';
import { orm, schema } from '../src/db';
import { ORIGIN, addFollows, addUser, callAsReader } from './helpers';

// What the tests of the reading view's endpoints share: the rows they start from, and the requests most of them make.

const ICON = 'data:image/png;base64,iVBORw0KGgo=';

/** Where the podcast's episodes are in Apple Podcasts. */
export const APPLE_SHOW = 'https://podcasts.apple.com/us/podcast/show/id1000000001';

/** An item's page in Apple Podcasts, if it is the podcast's. */
function podcastLink(sourceId: number, id: string): string | null {
    return sourceId === 3 ? `${APPLE_SHOW}?i=${id}` : null;
}

/**
 * Three sources, one per tab, which `followers` follow, and one version of the preferences for items to be scored
 * against.
 */
export async function sources(followers: readonly string[] = ['ada']): Promise<void> {
    const database = orm(env.DB);
    await database.insert(schema.source).values([
        { id: 1, name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read' },
        { id: 2, name: 'Channel', feedUrl: 'https://channel.example/feed', kind: 'watch' },
        { id: 3, name: 'Show', feedUrl: 'https://show.example/feed', kind: 'listen' },
    ]);
    await addUser();
    for (const follower of followers) {
        await addFollows(follower, { sourceId: 1 }, { sourceId: 2 }, { sourceId: 3 });
    }
    await database.insert(schema.preferencesVersion).values({ username: 'ada', id: 1, note: 'test', snapshot: '{}' });
    await database.insert(schema.siteIcon).values([
        { host: 'paper.example', dataUrl: ICON },
        { host: 'show.example', dataUrl: null },
    ]);
}

/**
 * A scored item from one of the three sources: good enough to make the cut at 50 or more, left out under "Other" below.
 */
export async function item(
    id: string,
    sourceId: number,
    score: number,
    fields: {
        title?: string;
        summary?: string;
        category?: string;
        reason?: string;
        duplicateOf?: string;
        link?: string;
        /** A podcast's is its id's page in Apple Podcasts unless given; null for one Apple does not list. */
        appleLink?: string | null;
        seenAt?: Moment;
        /** Whose it is: each of these readers has the score. */
        readers?: readonly string[];
    } = {},
): Promise<void> {
    const host = ['paper', 'channel', 'show'][sourceId - 1] ?? 'paper';
    const database = orm(env.DB);
    await database.insert(schema.item).values({
        id,
        sourceId,
        title: fields.title ?? `Title of ${id}`,
        link: fields.link ?? `https://${host}.example/${id}`,
        summary: fields.summary ?? `Summary of ${id}`,
        publishedOn: '2026-12-07' as Day,
        appleLink: fields.appleLink === undefined ? podcastLink(sourceId, id) : fields.appleLink,
        ...(fields.seenAt === undefined ? {} : { createdAt: fields.seenAt, updatedAt: fields.seenAt }),
    });
    const judged = {
        itemId: id,
        score,
        category: fields.category ?? (score >= 50 ? 'keep' : 'Other'),
        topic: `Topic of ${id}`,
        reason: fields.reason ?? `Reason for ${id}`,
        duplicateOf: fields.duplicateOf ?? null,
        model: 'test-model',
        preferencesVersionId: 1,
    };
    for (const username of fields.readers ?? ['ada']) {
        await addUser(username);
        await database.insert(schema.score).values({ ...judged, username });
    }
}

/** What `GET /api/reading-view` answers the reader. */
export async function readingView(username?: string): Promise<ReadingView> {
    const response = await callAsReader('/api/reading-view', {}, username);
    return valibot.parse(READING_VIEW, await response.json());
}

/** Marks or unmarks items as the reader, from the site's own origin. */
export async function write(method: string, body: unknown, username?: string): Promise<Response> {
    return callAsReader(
        '/api/item-state',
        {
            method,
            headers: { origin: ORIGIN, 'content-type': 'application/json' },
            body: JSON.stringify(body),
        },
        username,
    );
}

/** Records that `id` was closed at `second` seconds past the minute. */
export async function close(id: string, second: number, state: ItemState = 'read'): Promise<void> {
    const at = `2026-12-10T08:00:${String(second).padStart(2, '0')}.000Z` as Moment;
    await addUser();
    await orm(env.DB)
        .insert(schema.itemState)
        .values({ username: 'ada', itemId: id, state, createdAt: at, updatedAt: at });
}

/** When an item first seen `days` days ago was first seen. */
export function daysAgo(days: number): Moment {
    return momentOf(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
}
