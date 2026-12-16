import { API, type Day, type ItemState, type LeftOut, type ReadingView } from '@news/shared';
import { type AnyColumn, type SQL, and, eq, gte, inArray, isNotNull, max, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { seenSince } from '../pipeline/cut';
import { isShort } from '../pipeline/feed';
import { scoreOf } from '../pipeline/scores';
import { type Scored, layOut } from './layout';
import { blankOf, isFirstComing } from './blank';
import { hasClosed } from './closed';
import { canOpen, closedBy, opensAt } from './link';
import { AGED_OUT, type LeftOutItem, byReason, dislikesOf } from './left-out';
import { readers, recentlyRead } from './people';
import { setupOf } from './setup';
import { type Standing, standings } from './standing';
import { versionIds } from './versions';

/** What some feeds end a summary with: "The post … appeared first on …", at most this long. */
const POST_FOOTER = 'The post ';
const POST_FOOTER_MAX = 200 + POST_FOOTER.length;

/** `summary` without the feed's "The post … appeared first on …" line at its end. */
function withoutPostFooter(summary: string): string {
    const start = summary.lastIndexOf(POST_FOOTER);
    return start !== -1 && summary.length - start <= POST_FOOTER_MAX ? summary.slice(0, start).trimEnd() : summary;
}

/** What a trial made of an item where it judged it, and what the live score holds where it did not. */
function either<Value>(ofTrial: AnyColumn, live: AnyColumn): SQL<Value> {
    return sql<Value>`CASE WHEN ${schema.trialScore.itemId} IS NULL THEN ${live} ELSE ${ofTrial} END`;
}

/**
 * Every scored item young enough to make the cut or read lately by someone the user follows, with what showing it and telling where it stands need. Under a trial
 * its judgment is the trial's where the trial has one, and `live` is what the live score holds either way.
 *
 * @param trialId - The trial to read the scores of; null for the live scores alone.
 */
export async function scoredRows(database: Orm, username: string, now: Date, trialId: number | null) {
    const { item, itemState, score, source, storyItem, trialScore } = schema;
    const shared = await recentlyRead(database, username, now);
    const found = await database
        .select({
            id: item.id,
            tab: source.kind,
            link: item.link,
            opens: opensAt,
            canOpen: canOpen.mapWith(Boolean),
            title: item.title,
            summary: item.summary,
            why: either<string>(trialScore.reason, score.reason),
            source: source.name,
            publishedOn: item.publishedOn,
            image: item.imageUrl,
            score: either<number>(trialScore.score, score.score),
            category: either<string>(trialScore.category, score.category),
            duplicateOf: either<string | null>(trialScore.duplicateOf, score.duplicateOf),
            topic: either<string>(trialScore.topic, score.topic),
            cadence: source.cadence,
            seenAt: item.createdAt,
            storyId: storyItem.storyId,
            state: itemState.state,
            closedAt: itemState.updatedAt,
            live: { score: score.score, category: score.category, reason: score.reason },
        })
        .from(item)
        .innerJoin(score, scoreOf(username))
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(storyItem, eq(storyItem.itemId, item.id))
        .leftJoin(itemState, closedBy(username))
        // No trial has the id 0, so without one every judgment is the live score's.
        .leftJoin(trialScore, and(eq(trialScore.itemId, item.id), eq(trialScore.trialId, trialId ?? 0)))
        .where(
            or(
                gte(item.createdAt, seenSince(now)),
                // One value however many there are, since D1 takes a hundred in a statement.
                sql`${item.id} IN (SELECT value FROM json_each(${JSON.stringify([...shared.keys()])}))`,
            ),
        )
        .all();
    // Shorts collected before the pipeline began leaving them out. The icon is the item's own site's, wherever it
    // opens.
    return found
        .filter((row) => !isShort(row.link))
        .map(({ link, opens, ...row }) => ({
            ...row,
            link: opens,
            host: new URL(link).host,
            sharedBy: shared.get(row.id) ?? [],
        }));
}

/**
 * The reading view: what made the cut, in the order the tabs show it, and what was left out or has aged out and was not
 * closed since. The order is worked out over everything that made the cut and what the user has cleared is dropped
 * afterwards, so clearing an item never reshuffles the ones that remain. Only items young enough to make the cut are
 * read, and what someone the user follows has read lately, so the left-out list covers the same days.
 *
 * @param trialId - A trial to show the reading view under; null for the reading view as it is.
 */
export async function buildReadingView(
    database: Orm,
    username: string,
    trialId: number | null = null,
): Promise<Omit<ReadingView, 'run'>> {
    const now = new Date();
    const [setup, read, skipped] = await Promise.all([
        setupOf(database, username),
        hasClosed(database, username, 'read'),
        hasClosed(database, username, 'skipped'),
    ]);
    const closed = { read, skipped };
    const isNew = !read && !skipped;
    if (trialId === null && isNew && (await isFirstComing(database, username, now))) {
        return { items: [], leftOut: [], hasClosed: closed, setup, blank: 'checking' };
    }
    const [rows, icons, dislikes, checkedAt] = await Promise.all([
        scoredRows(database, username, now, trialId),
        database
            .select({ host: schema.siteIcon.host })
            .from(schema.siteIcon)
            .where(isNotNull(schema.siteIcon.dataUrl))
            .all(),
        dislikesOf(database, username, trialId),
        lastChecked(database, username),
    ]);
    const withIcon = new Set(icons.map((icon) => icon.host));
    const stands = standings(rows, now);
    const isAt = (id: string, where: Standing): boolean => stands.get(id)?.is === where;
    // Every version counts towards where its story stands, but only one the user can open is shown.
    const shown = rows.filter((row) => row.canOpen);
    const scored = shown.map((row): Scored => ({
        ...row,
        summary: withoutPostFooter(row.summary),
        icon: withIcon.has(row.host) ? `${API.icon}/${row.host}` : null,
        isGone: checkedAt !== null && (stands.get(row.id)?.closedAt ?? checkedAt) < checkedAt,
    }));
    const readBy = await readers(
        database,
        username,
        shown.map(({ id }) => id),
    );
    const items = layOut(scored, now)
        .filter((placed) => isAt(placed.id, 'madeCut'))
        .map((placed) => ({ ...placed, readBy: readBy(placed.id) }));
    const low = leftOut(shown, isAt, dislikes, readBy);
    const isBare = items.length === 0 && low.length === 0;
    // One who has stopped following everything keeps what they had. Only one who never had anything is welcomed.
    if (setup === 'sources') {
        return { items, leftOut: low, hasClosed: closed, setup: isBare && isNew ? setup : null, blank: null };
    }
    return {
        items,
        leftOut: low,
        hasClosed: closed,
        blank: isBare && isNew ? await blankOf(database, username, now) : null,
        // A trial is the user saying something of their preferences.
        setup: trialId === null ? setup : null,
    };
}

/** When the user's latest run ended; null before their first. */
async function lastChecked(database: Orm, username: string): Promise<string | null> {
    const { run } = schema;
    const latest = await database
        .select({ at: max(run.finishedAt) })
        .from(run)
        .where(eq(run.username, username))
        .get();
    return latest?.at ?? null;
}

/** A scored item as the lists of what was left out need it. */
interface Candidate {
    id: string;
    link: string;
    title: string;
    source: string;
    publishedOn: Day;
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
 * What was left out and the user has not closed, grouped by reason, each best scored first: what never made
 * the cut, under the reason the scorer gave, and what aged out. A duplicate links to the item that covers its story
 * better, when that item is still among those read, closed or not.
 */
function leftOut(
    rows: readonly Candidate[],
    isAt: (id: string, where: Standing) => boolean,
    dislikes: readonly string[],
    readBy: (id: string) => string[],
): LeftOut[] {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const idsOf = versionIds(rows);
    const low = rows
        .filter((row) => isAt(row.id, 'leftOut'))
        .toSorted(byScore)
        .map((row): LeftOutItem => {
            const { id, link, title, source, publishedOn, category, why, duplicateOf } = row;
            const other = duplicateOf === null ? undefined : byId.get(duplicateOf);
            return {
                reason: category,
                id,
                ids: idsOf(row),
                link,
                title,
                source,
                publishedOn,
                why,
                duplicateOf:
                    other === undefined ? null : { link: other.link, title: other.title, source: other.source },
                readBy: readBy(id),
            };
        });
    return byReason([...low, ...agedOut(rows, isAt, readBy)], dislikes);
}

/**
 * What aged out, best scored first by the score it was given. A story is one row, its best scored version, and is
 * here only once none of its versions still makes the cut.
 */
function agedOut(
    rows: readonly Candidate[],
    isAt: (id: string, where: Standing) => boolean,
    readBy: (id: string) => string[],
): LeftOutItem[] {
    const aged = rows.filter((row) => isAt(row.id, 'agedOut')).toSorted(byScore);
    const live = new Set(rows.filter((row) => isAt(row.id, 'madeCut')).map((row) => row.storyId));
    const stories = Map.groupBy(aged, (row) => row.storyId);
    const idsOf = versionIds(rows);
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
                ids: idsOf(row),
                link,
                title,
                source,
                publishedOn,
                why: '',
                duplicateOf: null,
                readBy: readBy(id),
            },
        ];
    });
}

/**
 * Records that the user has read these items, or won't, replacing what was recorded before. Unknown ids are ignored.
 */
export async function mark(database: Orm, username: string, ids: readonly string[], state: ItemState): Promise<void> {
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
        .values(known.map(({ itemId }) => ({ username, itemId, state })))
        .onConflictDoUpdate({
            target: [itemState.username, itemState.itemId],
            set: { state: sql`excluded.state`, updatedAt: schema.NOW },
        });
}

/** Forgets that the user cleared these items, so they show again. */
export async function unmark(database: Orm, username: string, ids: readonly string[]): Promise<void> {
    const { itemState } = schema;
    await database.delete(itemState).where(and(eq(itemState.username, username), inArray(itemState.itemId, [...ids])));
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
