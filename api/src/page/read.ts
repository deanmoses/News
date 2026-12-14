import { API, type ItemState, type LeftOut, type Page } from '@news/shared';
import { eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { isShort } from '../pipeline/feed';
import { KEEP, type Scored, layOut, seenSince } from './layout';

/** What some feeds end a summary with: "The post … appeared first on …", at most this long. */
const POST_FOOTER = 'The post ';
const POST_FOOTER_MAX = 200 + POST_FOOTER.length;

/** `summary` without the feed's "The post … appeared first on …" line at its end. */
function withoutPostFooter(summary: string): string {
    const start = summary.lastIndexOf(POST_FOOTER);
    return start !== -1 && summary.length - start <= POST_FOOTER_MAX ? summary.slice(0, start).trimEnd() : summary;
}

/**
 * The page: every item still to show, in the page's order, and what was left out and not closed since. The order is worked out over
 * everything eligible and what the reader has cleared is dropped afterwards, so clearing an item never reshuffles the
 * ones that remain. Only items young enough to reach the page are read, so the left-out list covers the same days.
 */
export async function readPage(database: Orm): Promise<Omit<Page, 'run'>> {
    const { item, itemState, score, siteIcon, source, storyItem } = schema;
    const now = new Date();
    const [found, icons, cleared] = await Promise.all([
        database
            .select({
                id: item.id,
                tab: source.kind,
                link: item.link,
                title: item.title,
                summary: item.summary,
                why: score.reason,
                source: source.name,
                publishedOn: item.publishedOn,
                image: item.imageUrl,
                score: score.score,
                category: score.category,
                duplicateOf: score.duplicateOf,
                topic: score.topic,
                cadence: source.cadence,
                seenAt: item.createdAt,
                storyId: storyItem.storyId,
            })
            .from(item)
            .innerJoin(score, eq(score.itemId, item.id))
            .innerJoin(source, eq(source.id, item.sourceId))
            .leftJoin(storyItem, eq(storyItem.itemId, item.id))
            .where(gte(item.createdAt, seenSince(now)))
            .all(),
        database.select({ host: siteIcon.host }).from(siteIcon).where(isNotNull(siteIcon.dataUrl)).all(),
        database.select({ id: itemState.itemId }).from(itemState).all(),
    ]);
    // Shorts collected before the pipeline began leaving them out.
    const rows = found.filter((row) => !isShort(row.link));
    const withIcon = new Set(icons.map((icon) => icon.host));
    const gone = new Set(cleared.map((state) => state.id));
    const scored = rows.map((row): Scored => {
        const { host } = new URL(row.link);
        return {
            ...row,
            summary: withoutPostFooter(row.summary),
            icon: withIcon.has(host) ? `${API.icon}/${host}` : null,
        };
    });
    const items = layOut(scored, now).filter((placed) => placed.ids.every((id) => !gone.has(id)));
    return { items, leftOut: leftOut(rows, gone) };
}

/**
 * What scored too low to show and the reader has not closed, grouped by the reason it was left out: "Lower ranked"
 * first, "Other" last, and the commonest reason first between them. A duplicate links to the item that covers its story better, when that item is still among those read,
 * closed or not.
 */
function leftOut(
    rows: readonly {
        id: string;
        link: string;
        title: string;
        source: string;
        publishedOn: string;
        score: number;
        category: string;
        why: string;
        duplicateOf: string | null;
    }[],
    gone: ReadonlySet<string>,
): LeftOut[] {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const low = rows
        .filter((row) => row.score < KEEP && !gone.has(row.id))
        .toSorted((first, second) => second.score - first.score || first.link.localeCompare(second.link));
    return [...Map.groupBy(low, (row) => row.category)]
        .map(([reason, group]) => ({
            reason,
            items: group.map(({ id, link, title, source, publishedOn, why, duplicateOf }) => {
                const other = duplicateOf === null ? undefined : byId.get(duplicateOf);
                return {
                    id,
                    link,
                    title,
                    source,
                    publishedOn,
                    // The prompt once asked for the category again here, which says nothing more.
                    why: why === reason ? '' : why,
                    duplicateOf:
                        other === undefined ? null : { link: other.link, title: other.title, source: other.source },
                };
            }),
        }))
        .toSorted(
            (first, second) =>
                placeOf(first.reason) - placeOf(second.reason) ||
                second.items.length - first.items.length ||
                first.reason.localeCompare(second.reason),
        );
}

/** Where a left-out reason goes when it does not go among the rest: "Lower ranked" first, "Other" last. */
const PLACES = new Map([
    ['Lower ranked', -1],
    ['Other', 1],
]);

function placeOf(reason: string): number {
    return PLACES.get(reason) ?? 0;
}

/** Records that the reader has read these items, or won't, replacing what was recorded before. Unknown ids are ignored. */
export async function mark(database: Orm, ids: readonly string[], state: ItemState): Promise<void> {
    const { item, itemState } = schema;
    const known = await database
        .select({ itemId: item.id })
        .from(item)
        .where(inArray(item.id, [...ids]))
        .all();
    if (known.length === 0) {
        return;
    }
    await database
        .insert(itemState)
        .values(known.map(({ itemId }) => ({ itemId, state })))
        .onConflictDoUpdate({ target: itemState.itemId, set: { state: sql`excluded.state`, updatedAt: schema.NOW } });
}

/** Forgets that the reader cleared these items, so they show again. */
export async function unmark(database: Orm, ids: readonly string[]): Promise<void> {
    await database.delete(schema.itemState).where(inArray(schema.itemState.itemId, [...ids]));
}

/** A site's icon as the image it is, or null when the site has none. */
export async function readIcon(database: Orm, host: string): Promise<{ type: string; bytes: Uint8Array } | null> {
    const row = await database
        .select({ dataUrl: schema.siteIcon.dataUrl })
        .from(schema.siteIcon)
        .where(eq(schema.siteIcon.host, host))
        .get();
    const match = /^data:(?<type>image\/[^,;]+);base64,(?<data>.+)$/v.exec(row?.dataUrl ?? '');
    const { type, data } = match?.groups ?? {};
    return type === undefined || data === undefined ? null : { type, bytes: Uint8Array.fromBase64(data) };
}
