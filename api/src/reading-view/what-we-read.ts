import { API, type SharedRead, type WhatWeRead } from '@news/shared';
import { eq, isNotNull, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { isShort } from '../pipeline/feed';
import { canOpen, opensAt } from './link';
import { readHere } from './people';

// The page of what everyone here is reading. It is a record of what people read and not a suggestion to read it, so it
// asks nothing of the user's scores, likes or dislikes, nor of whom they follow.

/** How many one request answers. */
const PART = 50;

/**
 * What everyone here has read, `username` included, whichever of them the user follows: the part that starts at `from`,
 * the one marked latest first. What was read since the part before moves the rest along, so an item can come twice.
 */
export async function readWhatWeRead(database: Orm, username: string, from: number): Promise<WhatWeRead> {
    const { item, siteIcon, source, storyItem } = schema;
    const found = await readHere(database, canOpen, from, PART + 1);
    const part = found.slice(0, PART);
    // One value however many there are, since D1 takes a hundred in a statement.
    const within = (values: readonly (string | number | null)[]) =>
        sql`(SELECT value FROM json_each(${JSON.stringify(values)}))`;
    const [rows, versions, icons] = await Promise.all([
        database
            .select({
                id: item.id,
                tab: source.kind,
                link: item.link,
                opens: opensAt,
                title: item.title,
                source: source.name,
                publishedOn: item.publishedOn,
                image: item.imageUrl,
            })
            .from(item)
            .innerJoin(source, eq(source.id, item.sourceId))
            .where(sql`${item.id} IN ${within(part.flatMap(({ ids }) => ids))}`)
            .all(),
        database
            .select({ id: storyItem.itemId, storyId: storyItem.storyId })
            .from(storyItem)
            .where(sql`${storyItem.storyId} IN ${within(part.map(({ storyId }) => storyId))}`)
            .all(),
        database.select({ host: siteIcon.host }).from(siteIcon).where(isNotNull(siteIcon.dataUrl)).all(),
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const byStory = Map.groupBy(versions, ({ storyId }) => storyId);
    const withIcon = new Set(icons.map(({ host }) => host));

    const items = part.flatMap(({ ids, storyId, readers }): SharedRead[] => {
        // Which version shows is the same for everyone, and says nothing of what any of them was shown: one with a
        // picture, the earliest. Shorts were collected before the pipeline began leaving them out.
        const [first, ...others] = ids
            .flatMap((id) => byId.get(id) ?? [])
            .filter(({ link }) => !isShort(link))
            .toSorted(
                (one, other) =>
                    Number(other.image !== null) - Number(one.image !== null) ||
                    one.publishedOn.localeCompare(other.publishedOn) ||
                    one.id.localeCompare(other.id),
            );
        if (first === undefined) {
            return [];
        }
        const { link, opens, ...shown } = first;
        const { host } = new URL(link);
        return [
            {
                ...shown,
                ids: storyId === null ? ids : (byStory.get(storyId) ?? []).map(({ id }) => id).toSorted(),
                link: opens,
                icon: withIcon.has(host) ? `${API.icon}/${host}` : null,
                also: others.map((other) => ({ source: other.source, link: other.opens, tab: other.tab })),
                readBy: readers.filter((reader) => reader !== username),
                youRead: readers.includes(username),
            },
        ];
    });
    return { items, next: found.length > PART ? from + PART : null };
}
