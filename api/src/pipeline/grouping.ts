import type Anthropic from '@anthropic-ai/sdk';
import { asc, eq, gte, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { CUT, faded, seenSince } from './cut';
import { faultOf } from './fault';
import { isShort } from './clean';
import { askGroups } from './group';
import { chunks } from './pool';
import { bestScores } from './scores';

/** Rows per insert. D1 takes at most 100 bound values in a statement. */
const ROWS_PER_INSERT = 10;
/**
 * The most new clusters one answer may start when `unasked` of the items have not been asked about before. A day brings
 * one or two; the first run, over some 450 items never grouped, found eight, and a new user's first is as that was. An
 * answer with more is the model gone wrong, and none of it is applied.
 */
function mostNewClusters(unasked: number): number {
    return 12 + Math.floor(unasked / 40);
}

/** What a run's grouping did. */
export interface GroupingOutcome {
    /** How many items the model was asked about: 0 when it was not asked. */
    groupingAsked: number;
    clustersAdded: number;
    /** Items put in a cluster, new or old. */
    itemsGrouped: number;
    /** Why the items were not grouped, when they should have been. The next run asks about them. */
    groupingStopped: string | null;
    groupingInputTokens: number;
    groupingOutputTokens: number;
}

/** A run that did not ask. */
export const NOT_GROUPED: GroupingOutcome = {
    groupingAsked: 0,
    clustersAdded: 0,
    itemsGrouped: 0,
    groupingStopped: null,
    groupingInputTokens: 0,
    groupingOutputTokens: 0,
};

/** Everything that makes the cut at `now` for any user, read or not, the earliest published first. */
async function everythingShown(database: Orm, now: Date) {
    const { item, source, clusterItem } = schema;
    const best = bestScores(database);
    const scored = await database
        .select({
            id: item.id,
            source: source.name,
            kind: source.kind,
            publishedOn: item.publishedOn,
            title: item.title,
            summary: item.summary,
            link: item.link,
            score: best.score,
            cadence: source.cadence,
            seenAt: item.createdAt,
            clusterId: clusterItem.clusterId,
            isAsked: item.groupingAsked,
        })
        .from(item)
        .innerJoin(best, eq(best.itemId, item.id))
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(clusterItem, eq(clusterItem.itemId, item.id))
        .where(gte(item.createdAt, seenSince(now)))
        .orderBy(asc(item.publishedOn), asc(item.id))
        .all();
    return scored.filter((row) => faded(row, now) >= CUT && !isShort(row.link));
}

function needsGrouping(shown: readonly { isAsked: boolean }[], isForced: boolean): boolean {
    return shown.length >= 2 && (isForced || shown.some(({ isAsked }) => !isAsked));
}

/** Whether groupItems() would ask the model, so that a run with nothing to group need not wait for its turn to. */
export async function isGroupingDue(database: Orm, now: Date, isForced: boolean): Promise<boolean> {
    return needsGrouping(await everythingShown(database, now), isForced);
}

/**
 * Finds the items that repeat one another among everything that makes the cut at `now` for any user, read or not, and
 * stores them as clusters, which are everyone's. It asks only when there is an item the model has not been asked about,
 * whichever run scored it, and then about the whole list, which found more than asking about the day's items alone and
 * gives a repeat it missed another chance. An item counts as asked about once an answer has been used.
 *
 * Only one may go on at a time, or two could store the same cluster twice: api/src/pipeline/runs.ts gives out the turns.
 *
 * Its answer only ever adds: an item with no cluster joins the one cluster the rest of its group is in, or a group with no
 * cluster starts one. An item never leaves a cluster or changes to another, and two clusters are never joined, so the
 * reading view holds still however the model's answers differ from day to day.
 *
 * @param isForced - Whether to ask even when there is nothing the model has not been asked about.
 */
export async function groupItems(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    now: Date,
    isForced = false,
): Promise<GroupingOutcome> {
    const { item, cluster, clusterItem } = schema;
    const madeCut = await everythingShown(database, now);
    if (!needsGrouping(madeCut, isForced)) {
        return NOT_GROUPED;
    }

    const outcome = { ...NOT_GROUPED, groupingAsked: madeCut.length };
    let groups;
    try {
        const answer = await askGroups(client, madeCut);
        outcome.groupingInputTokens = answer.inputTokens;
        outcome.groupingOutputTokens = answer.outputTokens;
        if (answer.stopped !== null) {
            return { ...outcome, groupingStopped: answer.stopped };
        }
        ({ groups } = answer);
    } catch (error) {
        return { ...outcome, groupingStopped: faultOf(error) };
    }

    const clusterOf = new Map(madeCut.map((row) => [row.id, row.clusterId]));
    const additions = groups.flatMap(({ label, ids }) => {
        const clusters = new Set(ids.map((id) => clusterOf.get(id) ?? null).filter((id) => id !== null));
        const [clusterId = null] = clusters;
        const joining = ids.filter((id) => (clusterOf.get(id) ?? null) === null);
        // A group that spans two clusters would join them, which is not this stage's to do.
        return clusters.size > 1 || joining.length === 0 ? [] : [{ label, clusterId, joining }];
    });
    const starting = additions.filter((addition) => addition.clusterId === null).length;
    if (starting > mostNewClusters(madeCut.filter(({ isAsked }) => !isAsked).length)) {
        return { ...outcome, groupingStopped: `an answer that starts ${String(starting)} groups at once` };
    }

    for (const { label, clusterId, joining } of additions) {
        const joined =
            clusterId ?? (await database.insert(cluster).values({ label }).returning({ id: cluster.id }).get()).id;
        for (const ids of chunks(joining, ROWS_PER_INSERT)) {
            // A step tried again finds some already in.
            const inserted = await database
                .insert(clusterItem)
                .values(ids.map((itemId) => ({ itemId, clusterId: joined })))
                .onConflictDoNothing()
                .returning({ itemId: clusterItem.itemId });
            outcome.itemsGrouped += inserted.length;
        }
        outcome.clustersAdded += clusterId === null ? 1 : 0;
    }
    // Last, so that a step that fails before here asks again. One value for them all: D1 takes a hundred in a statement.
    const asked = JSON.stringify(madeCut.map(({ id }) => id));
    await database
        .update(item)
        .set({ groupingAsked: true })
        .where(sql`${item.id} IN (SELECT value FROM json_each(${asked}))`);
    return outcome;
}
