import { API, type ItemState, type LeftOut, type Page } from '@news/shared';
import { eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { isShort } from '../pipeline/feed';
import { type Scored, layOut, seenSince } from './layout';
import { canOpen, opensAt } from './link';
import { AGED_OUT, type LeftOutItem, byReason } from './left-out';
import { type Standing, standings } from './standing';

/** What some feeds end a summary with: "The post … appeared first on …", at most this long. */
const POST_FOOTER = 'The post ';
const POST_FOOTER_MAX = 200 + POST_FOOTER.length;

/** `summary` without the feed's "The post … appeared first on …" line at its end. */
function withoutPostFooter(summary: string): string {
    const start = summary.lastIndexOf(POST_FOOTER);
    return start !== -1 && summary.length - start <= POST_FOOTER_MAX ? summary.slice(0, start).trimEnd() : summary;
}

/**
 * The page: every item still to show, in the page's order, and what was left out or has aged out and was not closed
 * since. The order is worked out over everything eligible and what the reader has cleared is dropped afterwards, so
 * clearing an item never reshuffles the ones that remain. Only items young enough to reach the page are read, so the
 * left-out list covers the same days.
 */
export async function readPage(database: Orm): Promise<Omit<Page, 'run'>> {
    const { item, itemState, score, siteIcon, source, storyItem } = schema;
    const now = new Date();
    const [found, icons] = await Promise.all([
        database
            .select({
                id: item.id,
                tab: source.kind,
                link: item.link,
                opens: opensAt,
                canOpen: canOpen.mapWith(Boolean),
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
                state: itemState.state,
                closedAt: itemState.updatedAt,
            })
            .from(item)
            .innerJoin(score, eq(score.itemId, item.id))
            .innerJoin(source, eq(source.id, item.sourceId))
            .leftJoin(storyItem, eq(storyItem.itemId, item.id))
            .leftJoin(itemState, eq(itemState.itemId, item.id))
            .where(gte(item.createdAt, seenSince(now)))
            .all(),
        database.select({ host: siteIcon.host }).from(siteIcon).where(isNotNull(siteIcon.dataUrl)).all(),
    ]);
    // Shorts collected before the pipeline began leaving them out. The icon is the item's own site's, wherever it opens.
    const rows = found
        .filter((row) => !isShort(row.link))
        .map(({ link, opens, ...row }) => ({ ...row, link: opens, host: new URL(link).host }));
    const withIcon = new Set(icons.map((icon) => icon.host));
    const stands = standings(rows, now);
    const isAt = (id: string, where: Standing): boolean => stands.get(id)?.is === where;
    // Every version counts towards where its story stands, but only one the reader can open is shown.
    const shown = rows.filter((row) => row.canOpen);
    const scored = shown.map((row): Scored => ({
        ...row,
        summary: withoutPostFooter(row.summary),
        icon: withIcon.has(row.host) ? `${API.icon}/${row.host}` : null,
    }));
    const items = layOut(scored, now).filter((placed) => isAt(placed.id, 'page'));
    return { items, leftOut: leftOut(shown, isAt) };
}

/** A scored item as the lists of what is not on the page need it. */
interface Candidate {
    id: string;
    link: string;
    title: string;
    source: string;
    publishedOn: string;
    score: number;
    category: string;
    why: string;
    duplicateOf: string | null;
    storyId: number | null;
}

/** Best scored first, and the same way round each time between equals. */
function byScore(first: Candidate, second: Candidate): number {
    return second.score - first.score || first.link.localeCompare(second.link);
}

/**
 * What is not on the page and the reader has not closed, grouped by reason, each best scored first: what scored too low
 * to show, under the reason the scorer gave, and what aged out. A duplicate links to the item that covers its story
 * better, when that item is still among those read, closed or not.
 */
function leftOut(rows: readonly Candidate[], isAt: (id: string, where: Standing) => boolean): LeftOut[] {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const low = rows
        .filter((row) => isAt(row.id, 'leftOut'))
        .toSorted(byScore)
        .map(({ id, link, title, source, publishedOn, category, why, duplicateOf }): LeftOutItem => {
            const other = duplicateOf === null ? undefined : byId.get(duplicateOf);
            return {
                reason: category,
                id,
                ids: [id],
                link,
                title,
                source,
                publishedOn,
                why,
                duplicateOf:
                    other === undefined ? null : { link: other.link, title: other.title, source: other.source },
            };
        });
    return byReason([...low, ...agedOut(rows, isAt)]);
}

/**
 * What aged out, best scored first by the score it was given. A story is one row, its best scored version, and is
 * here only once none of its versions is on the page.
 */
function agedOut(rows: readonly Candidate[], isAt: (id: string, where: Standing) => boolean): LeftOutItem[] {
    const aged = rows.filter((row) => isAt(row.id, 'agedOut')).toSorted(byScore);
    const live = new Set(rows.filter((row) => isAt(row.id, 'page')).map((row) => row.storyId));
    const stories = Map.groupBy(aged, (row) => row.storyId);
    return aged.flatMap((row): LeftOutItem[] => {
        const versions = (row.storyId === null ? undefined : stories.get(row.storyId)) ?? [row];
        if (versions[0] !== row || (row.storyId !== null && live.has(row.storyId))) {
            return [];
        }
        const { id, link, title, source, publishedOn } = row;
        return [
            {
                reason: AGED_OUT,
                id,
                ids: versions.map((version) => version.id).toSorted(),
                link,
                title,
                source,
                publishedOn,
                why: '',
                duplicateOf: null,
            },
        ];
    });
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
