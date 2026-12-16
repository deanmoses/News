import type Anthropic from '@anthropic-ai/sdk';
import { asc, eq, gte } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import { CUT, faded, seenSince } from './cut';
import { faultOf } from './fault';
import { isShort } from './feed';
import { askGroups } from './group';
import { chunks } from './pool';
import { bestScores } from './scores';

/** Rows per insert. D1 takes at most 100 bound values in a statement. */
const ROWS_PER_INSERT = 10;
/**
 * The most new stories one answer may start after a run that scored `scored` items. A day brings one or two; the first
 * run, over some 450 items never grouped, found eight, and a new reader's first is as that was. An answer with more is
 * the model gone wrong, and none of it is applied.
 */
function mostNewStories(scored: number): number {
    return 12 + Math.floor(scored / 40);
}

/** What a run's grouping did. */
export interface GroupingOutcome {
    /** How many items the model was asked about: 0 when it was not asked. */
    groupingAsked: number;
    storiesAdded: number;
    /** Items put in a story, new or old. */
    itemsGrouped: number;
    /** Why the model's answer was not used, when it was not. The next run that scores something asks again. */
    groupingStopped: string | null;
    groupingInputTokens: number;
    groupingOutputTokens: number;
}

/** A run that did not ask. */
export const NOT_GROUPED: GroupingOutcome = {
    groupingAsked: 0,
    storiesAdded: 0,
    itemsGrouped: 0,
    groupingStopped: null,
    groupingInputTokens: 0,
    groupingOutputTokens: 0,
};

/**
 * Finds the items that repeat one another among everything that makes the cut at `now` for any reader, read or not, and
 * stores them as stories, which are everyone's. The model is asked about the whole list each time, which found more
 * than asking about the day's items alone and gives a repeat it missed another chance.
 *
 * Its answer only ever adds: an item with no story joins the one story the rest of its group is in, or a group with no
 * story starts one. An item never leaves a story or changes to another, and two stories are never joined, so the
 * reading view holds still however the model's answers differ from day to day.
 *
 * @param newlyScored - How many items the run scored, which is what there may be new stories among.
 */
export async function groupItems(
    database: Orm,
    client: Pick<Anthropic, 'messages'>,
    now: Date,
    newlyScored = 0,
): Promise<GroupingOutcome> {
    const { item, source, story, storyItem } = schema;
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
            storyId: storyItem.storyId,
        })
        .from(item)
        .innerJoin(best, eq(best.itemId, item.id))
        .innerJoin(source, eq(source.id, item.sourceId))
        .leftJoin(storyItem, eq(storyItem.itemId, item.id))
        .where(gte(item.createdAt, seenSince(now)))
        .orderBy(asc(item.publishedOn), asc(item.id))
        .all();
    const madeCut = scored.filter((row) => faded(row, now) >= CUT && !isShort(row.link));
    if (madeCut.length < 2) {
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

    const storyOf = new Map(madeCut.map((row) => [row.id, row.storyId]));
    const additions = groups.flatMap(({ label, ids }) => {
        const stories = new Set(ids.map((id) => storyOf.get(id) ?? null).filter((id) => id !== null));
        const [storyId = null] = stories;
        const joining = ids.filter((id) => (storyOf.get(id) ?? null) === null);
        // A group that spans two stories would join them, which is not this stage's to do.
        return stories.size > 1 || joining.length === 0 ? [] : [{ label, storyId, joining }];
    });
    const starting = additions.filter((addition) => addition.storyId === null).length;
    if (starting > mostNewStories(newlyScored)) {
        return { ...outcome, groupingStopped: `an answer that starts ${String(starting)} stories at once` };
    }

    for (const { label, storyId, joining } of additions) {
        const joined = storyId ?? (await database.insert(story).values({ label }).returning({ id: story.id }).get()).id;
        for (const ids of chunks(joining, ROWS_PER_INSERT)) {
            // A step tried again finds some already in.
            const inserted = await database
                .insert(storyItem)
                .values(ids.map((itemId) => ({ itemId, storyId: joined })))
                .onConflictDoNothing()
                .returning({ itemId: storyItem.itemId });
            outcome.itemsGrouped += inserted.length;
        }
        outcome.storiesAdded += storyId === null ? 1 : 0;
    }
    return outcome;
}
