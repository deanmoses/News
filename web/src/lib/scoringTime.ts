/**
 * About how many stories are scored in a minute. The one large run on record, on 16 December 2026, scored 927 in 442
 * seconds, fetching and grouping included, which is 126.
 */
const A_MINUTE = 120;

/** How long scoring `items` takes, no more exactly than it is known: to the nearest five minutes from ten on. */
export function minutesToScore(items: number): string {
    const exact = items / A_MINUTE;
    const count = exact < 10 ? Math.ceil(exact) : Math.round(exact / 5) * 5;
    return count === 1 ? 'a minute' : `${String(count)} minutes`;
}
