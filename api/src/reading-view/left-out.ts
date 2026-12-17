import type { LeftOut } from '@news/shared';
import { asc, eq } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { underTrial } from '../trial/proposal';

/** The reason over what made the cut and has since faded below it with age, which no scorer gives. */
export const AGED_OUT = 'Aged out';

/** An item that was left out, with the reason it goes under. */
export type LeftOutItem = LeftOut['items'][number] & { reason: string };

/**
 * Where a reason goes: "Lower ranked" first, then "Aged out", the user's dislikes in their order, any reason that is
 * none of these, and "Other" last.
 */
function placeOf(reason: string, dislikes: readonly string[]): number {
    const place = ['Lower ranked', AGED_OUT, ...dislikes].indexOf(reason);
    return place === -1 ? dislikes.length + (reason === 'Other' ? 3 : 2) : place;
}

/** The query for the names of the user's dislikes in their order. */
export function dislikeNames(database: Orm, username: string) {
    const { userDislike } = schema;
    return database
        .select({ name: userDislike.name })
        .from(userDislike)
        .where(eq(userDislike.username, username))
        .orderBy(asc(userDislike.position), asc(userDislike.id));
}

/** The names of the user's dislikes in their order, or as `trialId` proposes them. */
export async function dislikesOf(database: Orm, username: string, trialId: number | null = null): Promise<string[]> {
    const under = trialId === null ? null : await underTrial(database, trialId);
    const dislikes = under?.settings.dislikes ?? (await dislikeNames(database, username));
    return dislikes.map(({ name }) => name);
}

/**
 * `items` grouped by reason, each group keeping their order: "Lower ranked" first, then "Aged out", then `dislikes` in
 * their order, "Other" last, and the commonest first between reasons that are none of these.
 */
export function byReason(items: readonly LeftOutItem[], dislikes: readonly string[]): LeftOut[] {
    return [...Map.groupBy(items, (item) => item.reason)]
        .map(([reason, group]) => ({
            reason,
            items: group.map(({ id, ids, tab, link, title, source, publishedOn, why, duplicateOf, readBy }) => ({
                id,
                ids,
                tab,
                link,
                title,
                source,
                publishedOn,
                // The prompt once asked for the category again here, which says nothing more.
                why: why === reason ? '' : why,
                duplicateOf,
                readBy,
            })),
        }))
        .toSorted(
            (first, second) =>
                placeOf(first.reason, dislikes) - placeOf(second.reason, dislikes) ||
                second.items.length - first.items.length ||
                first.reason.localeCompare(second.reason),
        );
}
