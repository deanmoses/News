import type { SharedRead, WhatWeRead } from '@news/shared';
import { eq } from 'drizzle-orm';
import { type Orm, isAmong, schema } from '../db';
import { versionIds, versionsIn } from './clusters';
import { siteIcons } from './icons';
import { canOpen, opensAt } from './link';
import { readHere } from './people';
import { timesDoneOf, timesDoneRows } from './closed';

// The page of what everyone here is reading. It is a record of what people read and not a suggestion to read it, so it
// asks nothing of the user's scores, likes or dislikes, nor of whom they follow.

/** How many one request answers. */
const PART = 50;

/**
 * What everyone here has read, `username` included, whichever of them the user follows: the part that starts at `from`,
 * the one marked latest first. What was read since the part before moves the rest along, so an item can come twice.
 */
export async function readWhatWeRead(database: Orm, username: string, from: number): Promise<WhatWeRead> {
    const { item, source } = schema;
    const found = await readHere(database, canOpen, from, PART + 1);
    const part = found.slice(0, PART);
    // The two that are asked of the same database at once go in one call, since only so many can wait on it.
    const [[rows, done], versions, iconFor] = await Promise.all([
        database.batch([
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
                .where(
                    isAmong(
                        item.id,
                        part.flatMap(({ ids }) => ids),
                    ),
                ),
            timesDoneRows(database, username),
        ]),
        versionsIn(database, part),
        siteIcons(database),
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const idsOf = versionIds(versions);

    const items = part.flatMap(({ ids, clusterId, readers }): SharedRead[] => {
        // Which version shows is the same for everyone, and says nothing of what any of them was shown: one with a
        // picture, the earliest.
        const [first, ...others] = ids
            .flatMap((id) => byId.get(id) ?? [])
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
        return [
            {
                ...shown,
                ids: idsOf({ id: first.id, clusterId }),
                link: opens,
                icon: iconFor(link),
                also: others.map((other) => ({
                    id: other.id,
                    source: other.source,
                    link: other.opens,
                    tab: other.tab,
                })),
                readBy: readers.filter((reader) => reader !== username),
                youRead: readers.includes(username),
            },
        ];
    });
    return { items, next: found.length > PART ? from + PART : null, timesDone: timesDoneOf(done) };
}
