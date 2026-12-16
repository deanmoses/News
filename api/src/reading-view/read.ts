import type { Day, ItemState, LeftOut, ReadingView } from '@news/shared';
import { type AnyColumn, type SQL, and, eq, gte, inArray, max, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { seenSince } from '../pipeline/cut';
import { isShort } from '../pipeline/feed';
import { scoreOf } from '../pipeline/scores';
import { type Scored, layOut } from './layout';
import { blankOf, isFirstComing, isNewsComing, latestRunQuery } from './blank';
import { hasClosed } from './closed';
import { siteIcons } from './icons';
import { canOpen, closedBy, opensAt } from './link';
import { AGED_OUT, type LeftOutItem, byReason, dislikesOf } from './left-out';
import { isInRecentlyRead, readersWhere, recentlyRead } from './people';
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
 * Every scored item young enough to make the cut or read lately by someone the user follows, with what showing it and
 * telling where it stands need; who has read each; and the user's latest run. Under a trial an item's judgment is the
 * trial's where the trial has one, and `live` is what the live score holds either way.
 *
 * It is all asked for at once, since the database is a long way off and a trip to it costs more than the reading does. The
 * run and the items are one batch, which is one moment: no run can end between the reading of the two.
 *
 * @param trialId - The trial to read the scores of; null for the live scores alone.
 */
export async function scoredRows(database: Orm, username: string, now: Date, trialId: number | null) {
    const { item, itemState, score, source, clusterItem, trialScore } = schema;
    const isWanted = or(gte(item.createdAt, seenSince(now)), isInRecentlyRead(username, now));
    const items = database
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
            clusterId: clusterItem.clusterId,
            state: itemState.state,
            closedAt: itemState.updatedAt,
            live: { score: score.score, category: score.category, reason: score.reason },
        })
        .from(item)
        .innerJoin(score, scoreOf(username))
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(clusterItem, eq(clusterItem.itemId, item.id))
        .leftJoin(itemState, closedBy(username))
        // No trial has the id 0, so without one every judgment is the live score's.
        .leftJoin(trialScore, and(eq(trialScore.itemId, item.id), eq(trialScore.trialId, trialId ?? 0)))
        .where(isWanted);
    const [[[run], found], shared, readBy] = await Promise.all([
        // Drizzle reads a batch's columns by name, so no two here may have the same one.
        database.batch([latestRunQuery(database, username), items]),
        recentlyRead(database, username, now),
        readersWhere(database, username, isWanted),
    ]);
    // Shorts collected before the pipeline began leaving them out. The icon is the item's own site's, wherever it
    // opens.
    const rows = found
        .filter((row) => !isShort(row.link))
        .map(({ link, opens, ...row }) => ({
            ...row,
            link: opens,
            ownLink: link,
            sharedBy: shared.get(row.id) ?? [],
        }));
    return { rows, readBy: (id: string): string[] => readBy.get(id) ?? [], run };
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
    // All at once, since each wait for the database is one the user sits through (api/test/integration/trips.test.ts).
    const [setup, read, skipped, { rows, readBy, run }, iconFor, dislikes, checkedAt] = await Promise.all([
        setupOf(database, username),
        hasClosed(database, username, 'read'),
        hasClosed(database, username, 'skipped'),
        scoredRows(database, username, now, trialId),
        siteIcons(database),
        dislikesOf(database, username, trialId),
        lastChecked(database, username),
    ]);
    const closed = { read, skipped };
    const isNew = !read && !skipped;
    const isComing = trialId === null && (await isNewsComing(database, username, run, now));
    if (trialId === null && isNew && (await isFirstComing(database, username, run, now))) {
        return { items: [], leftOut: [], hasClosed: closed, setup, blank: 'checking', isComing };
    }
    const stands = standings(rows, now);
    const isAt = (id: string, where: Standing): boolean => stands.get(id)?.is === where;
    // Every version counts towards where its cluster stands, but only one the user can open is shown.
    const shown = rows.filter((row) => row.canOpen);
    const scored = shown.map((row): Scored => ({
        ...row,
        summary: withoutPostFooter(row.summary),
        icon: iconFor(row.ownLink),
        isGone: checkedAt !== null && (stands.get(row.id)?.closedAt ?? checkedAt) < checkedAt,
    }));
    const items = layOut(scored, now)
        .filter((placed) => isAt(placed.id, 'madeCut'))
        .map((placed) => ({ ...placed, readBy: readBy(placed.id) }));
    const low = leftOut(shown, isAt, dislikes, readBy);
    const isBare = items.length === 0 && low.length === 0;
    // One who has stopped following everything keeps what they had. Only one who never had anything is welcomed.
    if (setup === 'sources') {
        return { items, leftOut: low, hasClosed: closed, setup: isBare && isNew ? setup : null, blank: null, isComing };
    }
    return {
        items,
        leftOut: low,
        hasClosed: closed,
        blank: isBare && isNew ? await blankOf(database, username, now) : null,
        // A trial is the user saying something of their preferences.
        setup: trialId === null ? setup : null,
        isComing,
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
    clusterId: number | null;
}

/** Best scored first, and the same way round each time between equals. */
function byScore(first: Candidate, second: Candidate): number {
    return second.score - first.score || first.link.localeCompare(second.link);
}

/**
 * What was left out and the user has not closed, grouped by reason, each best scored first: what never made
 * the cut, under the reason the scorer gave, and what aged out. A duplicate links to the item that covers the same
 * news better, when that item is still among those read, closed or not.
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
 * What aged out, best scored first by the score it was given. A cluster is one row, its best scored version, and is
 * here only once none of its versions still makes the cut.
 */
function agedOut(
    rows: readonly Candidate[],
    isAt: (id: string, where: Standing) => boolean,
    readBy: (id: string) => string[],
): LeftOutItem[] {
    const aged = rows.filter((row) => isAt(row.id, 'agedOut')).toSorted(byScore);
    const live = new Set(rows.filter((row) => isAt(row.id, 'madeCut')).map((row) => row.clusterId));
    const clusters = Map.groupBy(aged, (row) => row.clusterId);
    const idsOf = versionIds(rows);
    return aged.flatMap((row): LeftOutItem[] => {
        const versions = (row.clusterId === null ? undefined : clusters.get(row.clusterId)) ?? [row];
        if (versions[0] !== row || (row.clusterId !== null && live.has(row.clusterId))) {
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
