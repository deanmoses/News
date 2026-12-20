import {
    type Day,
    type ItemState,
    type LeftOut,
    type Place,
    type ReadingView,
    type SourceKind,
    TAUGHT_AFTER,
    type TaughtAct,
} from '@news/shared';
import { type AnyColumn, type SQL, and, eq, gte, max, or, sql } from 'drizzle-orm';
import { type Orm, isAmong, schema } from '../db';
import { seenSince } from '../pipeline/cut';
import { scoreOf } from '../pipeline/scores';
import { type Scored, layOut } from './layout';
import { blankOf, isFirstComing, isNewsComing, latestRunQuery } from './blank';
import { allClosed } from './closed';
import { clustersOf, onePerCluster, versionIds } from './clusters';
import { siteIcons } from './icons';
import { canOpen, closedBy, opensAt } from './link';
import { AGED_OUT, type LeftOutItem, byReason, dislikesOf } from './left-out';
import { isInRecentlyRead, readersWhere, recentlyRead } from './people';
import { readSaid } from './setup';
import { type Standing, standings } from './standing';
import { stateOf } from '../trial/state';

/** What a trial made of an item where it judged it, and what the live score holds where it did not. */
function either<Value>(ofTrial: AnyColumn, live: AnyColumn): SQL<Value> {
    return sql<Value>`CASE WHEN ${schema.trialScore.itemId} IS NULL THEN ${live} ELSE ${ofTrial} END`;
}

/**
 * Every scored item young enough to make the cut or read lately by someone the user follows, with what showing it and
 * telling where it stands need; who has read each; the user's latest run, and when their last one ended. Under a trial an item's judgment is the
 * trial's where the trial has one, and `live` is what the live score holds either way.
 *
 * It is all asked for at once, since the database is a long way off and a trip to it costs more than the reading does. The
 * runs and the items are one batch, which is one moment: no run can end between the reading of them.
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
    // Null before their first run has ended.
    const ended = database
        .select({ checkedAt: max(schema.run.finishedAt) })
        .from(schema.run)
        .where(eq(schema.run.username, username));
    // The user's trial, whichever scores are read, since their own reading view says that they have one.
    const tried = database.select().from(schema.trial).where(eq(schema.trial.username, username));
    const [[[run], found, [checked], [trial]], shared, readBy] = await Promise.all([
        // Drizzle reads a batch's columns by name, so no two here may have the same one.
        database.batch([latestRunQuery(database, username), items, ended, tried]),
        recentlyRead(database, username, now),
        readersWhere(database, username, isWanted),
    ]);
    // The icon is the item's own site's, wherever it opens.
    const rows = found.map(({ link, opens, ...row }) => ({
        ...row,
        link: opens,
        ownLink: link,
        sharedBy: shared.get(row.id) ?? [],
    }));
    return {
        rows,
        readBy: (id: string): string[] => readBy.get(id) ?? [],
        run,
        checkedAt: checked?.checkedAt ?? null,
        trial: trial === undefined ? null : { id: trial.id, note: trial.note, state: stateOf(trial, now) },
    };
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
    const [said, { hasClosed, timesDone }, { rows, readBy, run, checkedAt, trial }, iconFor, proposed] =
        await Promise.all([
            readSaid(database, username),
            allClosed(database, username),
            scoredRows(database, username, now, trialId),
            siteIcons(database),
            trialId === null ? null : dislikesOf(database, username, trialId),
        ]);
    const { setup } = said;
    const dislikes = proposed ?? said.dislikes;
    const isNew = hasClosed.read.length === 0 && hasClosed.skipped.length === 0;
    const isComing = trialId === null && (await isNewsComing(database, username, run, now));
    if (trialId === null && isNew && (await isFirstComing(database, username, run, now))) {
        return { items: [], leftOut: [], hasClosed, timesDone, setup, blank: 'checking', isComing, trial };
    }
    const stands = standings(rows, now);
    const isAt = (id: string, where: Standing): boolean => stands.get(id)?.is === where;
    // Every version counts towards where its cluster stands, but only one the user can open is shown.
    const shown = rows.filter((row) => row.canOpen);
    const scored = shown.map((row): Scored => ({
        ...row,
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
        return {
            items,
            leftOut: low,
            hasClosed,
            timesDone,
            setup: isBare && isNew ? setup : null,
            blank: null,
            isComing,
            trial,
        };
    }
    return {
        items,
        leftOut: low,
        hasClosed,
        timesDone,
        blank: isBare && isNew ? await blankOf(database, username, now) : null,
        // A trial is the user saying something of their preferences.
        setup: trialId === null ? setup : null,
        isComing,
        trial,
    };
}

/** A scored item as the lists of what was left out need it. */
interface Candidate {
    id: string;
    tab: SourceKind;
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
            const { id, tab, link, title, source, publishedOn, category, why, duplicateOf } = row;
            const other = duplicateOf === null ? undefined : byId.get(duplicateOf);
            return {
                reason: category,
                id,
                ids: idsOf(row),
                tab,
                link,
                title,
                source,
                publishedOn,
                why,
                duplicateOf:
                    other === undefined
                        ? null
                        : { id: other.id, link: other.link, title: other.title, source: other.source },
                readBy: readBy(id),
            };
        });
    return byReason([...low, ...agedOut(rows, isAt, readBy)], dislikes);
}

/**
 * What aged out, best scored first by the score it was given. A cluster is one row in each tab it has a version in, the
 * best scored there, and is here only once none of its versions still makes the cut.
 */
function agedOut(
    rows: readonly Candidate[],
    isAt: (id: string, where: Standing) => boolean,
    readBy: (id: string) => string[],
): LeftOutItem[] {
    const aged = rows.filter((row) => isAt(row.id, 'agedOut')).toSorted(byScore);
    const live = new Set<number | null>(clustersOf(rows.filter((row) => isAt(row.id, 'madeCut'))));
    const idsOf = versionIds(rows);
    const ofTab = Map.groupBy(aged, (row) => row.tab);
    return [...ofTab.values()]
        .flatMap((its) => onePerCluster(its))
        .toSorted(byScore)
        .filter(({ clusterId }) => !live.has(clusterId))
        .map((row): LeftOutItem => {
            const { id, tab, link, title, source, publishedOn } = row;
            return {
                reason: AGED_OUT,
                id,
                ids: idsOf(row),
                tab,
                link,
                title,
                source,
                publishedOn,
                why: '',
                duplicateOf: null,
                readBy: readBy(id),
            };
        });
}

/**
 * Records that the user has read these items, or won't, replacing what was recorded before. Unknown ids are ignored.
 */
/**
 * Counts one more time that the user has done something they are told the meaning of, no further than `TAUGHT_AFTER`.
 */
function countOne(database: Orm, username: string, act: TaughtAct) {
    const { timesDone } = schema;
    return database
        .insert(timesDone)
        .values({ username, act, times: 1 })
        .onConflictDoUpdate({
            target: [timesDone.username, timesDone.act],
            set: { times: sql`min(${timesDone.times} + 1, ${TAUGHT_AFTER})`, updatedAt: schema.NOW },
        });
}

/**
 * Records that the user has read these items, or won't, and where they were when they said so; null when that is not
 * known. It counts as a time they closed something so, unless it only takes a restore back.
 */
export async function mark(
    database: Orm,
    username: string,
    ids: readonly string[],
    state: ItemState,
    { isUndo = false, place = null }: { isUndo?: boolean; place?: Place | null } = {},
): Promise<void> {
    const { item, itemState } = schema;
    const marked = database
        .insert(itemState)
        .select(
            // Every column of the table, in its order, as Drizzle asks.
            database
                .select({
                    username: sql<string>`${username}`.as('username'),
                    itemId: item.id,
                    state: sql<ItemState>`${state}`.as('state'),
                    place: sql<Place | null>`${place}`.as('place'),
                    createdAt: schema.NOW.as('created_at'),
                    updatedAt: schema.NOW.as('updated_at'),
                })
                .from(item)
                .where(isAmong(item.id, ids)),
        )
        .onConflictDoUpdate({
            target: [itemState.username, itemState.itemId],
            set: { state: sql`excluded.state`, place: sql`excluded.place`, updatedAt: schema.NOW },
        });
    await (isUndo ? marked : database.batch([marked, countOne(database, username, state)]));
}

/**
 * Records that the user opened an item, from `place`: once for an item, so opening it again only says when they last
 * did. Where they first opened it from stays: that is where they found it, and a later open is mostly from the search or
 * a closed list. It is theirs alone, and nothing is ranked by it or shown of it (`item_open`). An id that is no item's
 * records nothing.
 */
export async function recordOpen(database: Orm, username: string, id: string, place: Place): Promise<void> {
    const { item, itemOpen } = schema;
    await database
        .insert(itemOpen)
        .select(
            // Every column of the table, in its order, as Drizzle asks.
            database
                .select({
                    username: sql<string>`${username}`.as('username'),
                    itemId: item.id,
                    place: sql<Place>`${place}`.as('place'),
                    createdAt: schema.NOW.as('created_at'),
                    updatedAt: schema.NOW.as('updated_at'),
                })
                .from(item)
                .where(eq(item.id, id)),
        )
        .onConflictDoUpdate({
            target: [itemOpen.username, itemOpen.itemId],
            set: { updatedAt: schema.NOW },
        });
}

/**
 * Forgets that the user cleared these items, so they show again. It counts as a time they did `act`, restoring something
 * or taking back that they read it, and as nothing when `act` is null, as when it only takes back a close.
 */
export async function unmark(
    database: Orm,
    username: string,
    ids: readonly string[],
    act: 'restore' | 'retract' | null = 'restore',
): Promise<void> {
    const { itemState } = schema;
    const unmarked = database
        .delete(itemState)
        .where(and(eq(itemState.username, username), isAmong(itemState.itemId, ids)));
    await (act === null ? unmarked : database.batch([unmarked, countOne(database, username, act)]));
}
