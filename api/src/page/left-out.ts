import type { LeftOut } from '@news/shared';

/** The reason over what was on the page until its score faded with age, which no scorer gives. */
export const AGED_OUT = 'Aged out';

/** An item that is not on the page, with the reason it goes under. */
export type LeftOutItem = LeftOut['items'][number] & { reason: string };

/** Where a reason goes when it does not go among the rest: "Lower ranked" first, then "Aged out", and "Other" last. */
const PLACES = new Map([
    ['Lower ranked', -2],
    [AGED_OUT, -1],
    ['Other', 1],
]);

function placeOf(reason: string): number {
    return PLACES.get(reason) ?? 0;
}

/**
 * `items` grouped by reason, each group keeping their order: "Lower ranked" first, then "Aged out", "Other" last, and
 * the commonest reason first between them.
 */
export function byReason(items: readonly LeftOutItem[]): LeftOut[] {
    return [...Map.groupBy(items, (item) => item.reason)]
        .map(([reason, group]) => ({
            reason,
            items: group.map(({ id, ids, link, title, source, publishedOn, why, duplicateOf }) => ({
                id,
                ids,
                link,
                title,
                source,
                publishedOn,
                // The prompt once asked for the category again here, which says nothing more.
                why: why === reason ? '' : why,
                duplicateOf,
            })),
        }))
        .toSorted(
            (first, second) =>
                placeOf(first.reason) - placeOf(second.reason) ||
                second.items.length - first.items.length ||
                first.reason.localeCompare(second.reason),
        );
}
