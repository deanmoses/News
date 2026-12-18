import * as valibot from 'valibot';
import { DAY, MOMENT } from './dates.ts';
import { RUN_HEALTH } from './runs.ts';
import { ITEM_STATE, SOURCE_KIND } from './vocabulary.ts';

/** Another version of an item's cluster, linked from its "Also:" line. */
const ALSO = valibot.object({ source: valibot.string(), link: valibot.string(), tab: SOURCE_KIND });

/**
 * The usernames of those the user follows who have read the item or another version of its cluster, in order of name. It
 * never says who would not read it.
 */
const READ_BY = valibot.array(valibot.string());

/** One item in the tabs of the reading view: one that made the cut and that the user has not closed. */
export const TAB_ITEM = valibot.object({
    id: valibot.string(),
    /** Every item of its cluster, itself included, whatever each scored: what closing it closes. */
    ids: valibot.array(valibot.string()),
    tab: SOURCE_KIND,
    link: valibot.string(),
    title: valibot.string(),
    summary: valibot.string(),
    /** The one line on why it is here. */
    why: valibot.string(),
    source: valibot.string(),
    publishedOn: DAY,
    image: valibot.nullable(valibot.string()),
    /** Where the site's icon is served, when it has one. */
    icon: valibot.nullable(valibot.string()),
    also: valibot.array(ALSO),
    readBy: READ_BY,
});
export type TabItem = valibot.InferOutput<typeof TAB_ITEM>;

/**
 * What was left out and the user has not closed, under one reason: what never made the cut, each under the reason
 * the scorer gave, or "Aged out" for what made the cut and has since faded below it.
 */
const LEFT_OUT = valibot.object({
    reason: valibot.string(),
    items: valibot.array(
        valibot.object({
            id: valibot.string(),
            /** Every item of its cluster, itself included, whatever each scored: what closing it closes. */
            ids: valibot.array(valibot.string()),
            tab: SOURCE_KIND,
            link: valibot.string(),
            title: valibot.string(),
            source: valibot.string(),
            publishedOn: DAY,
            /** Why it was left out, in a line, or empty. */
            why: valibot.string(),
            /** For a duplicate, the item that covers the same news better, when it made the cut or was left out. */
            duplicateOf: valibot.nullable(
                valibot.object({ link: valibot.string(), title: valibot.string(), source: valibot.string() }),
            ),
            readBy: READ_BY,
        }),
    ),
});
export type LeftOut = valibot.InferOutput<typeof LEFT_OUT>;

/**
 * What `GET /api/reading-view` answers: every item the user could still be shown, best first across all three tabs,
 * and what was left out. The reading view shows the top of each tab and brings the next ones in as the user clears
 * those above. `run` is the pipeline's latest run, whose day heads the reading view; null before there has been one.
 */
/** How many items a user closes before they are no longer told what each way of closing means. */
export const TAUGHT_AFTER = 20;

export const READING_VIEW = valibot.object({
    items: valibot.array(TAB_ITEM),
    leftOut: valibot.array(LEFT_OUT),
    /** The tabs in which the user has closed anything, in each way, so that a list with nothing in it is not offered. */
    hasClosed: valibot.object({ read: valibot.array(SOURCE_KIND), skipped: valibot.array(SOURCE_KIND) }),
    /** How many items the user has closed, counted no further than `TAUGHT_AFTER`. */
    closedSoFar: valibot.number(),
    /**
     * What the user has yet to do to be set up: follow `sources`, or people, without which there is nothing to show, or say
     * anything of their `preferences`, without which the items are ranked for nobody in particular. Null once both are
     * done.
     */
    setup: valibot.nullable(valibot.picklist(['sources', 'preferences'])),
    /**
     * Why there is nothing at all to show a user who follows something and has closed nothing: no check for new
     * articles has begun since they last followed something (`waiting`), one is going on, the latest `failed` them, it
     * worked and their sources had `nothing` recent, or they follow only people, who have read nothing (`unread`). The
     * first news a user has is held back as `checking` until all of it is scored. Null when there is something, or when
     * they follow nothing.
     */
    blank: valibot.nullable(valibot.picklist(['waiting', 'checking', 'failed', 'nothing', 'unread'])),
    /** Whether the news of what the user has just followed is on its way, so that it is worth asking again for it. */
    isComing: valibot.boolean(),
    run: valibot.nullable(RUN_HEALTH),
});
export type ReadingView = valibot.InferOutput<typeof READING_VIEW>;

const IDS = valibot.pipe(valibot.array(valibot.string()), valibot.minLength(1), valibot.maxLength(50));

/** The body of `PUT /api/item-state`: the user has read these items, or won't. */
export const MARK_BODY = valibot.object({ ids: IDS, state: ITEM_STATE });
export type MarkBody = valibot.InferOutput<typeof MARK_BODY>;

/** The body of `DELETE /api/item-state`: undo, so the items show again. */
export const UNMARK_BODY = valibot.object({ ids: IDS });
export type UnmarkBody = valibot.InferOutput<typeof UNMARK_BODY>;

/** One item of a tab that the user closed, or one cluster of them: the version there they are likeliest to have seen. */
export const CLOSED_ITEM = valibot.object({
    id: valibot.string(),
    /** Every closed item of its cluster, itself included: what restoring it restores. */
    ids: valibot.array(valibot.string()),
    tab: SOURCE_KIND,
    link: valibot.string(),
    title: valibot.string(),
    source: valibot.string(),
    publishedOn: DAY,
    state: ITEM_STATE,
    closedAt: MOMENT,
    readBy: READ_BY,
});
export type ClosedItem = valibot.InferOutput<typeof CLOSED_ITEM>;

/**
 * What `GET /api/closed` answers: what the user read of one tab, or what they would not, latest first. `next` is what to ask for
 * `before` to get the ones closed earlier; null when there are none.
 */
export const CLOSED = valibot.object({ items: valibot.array(CLOSED_ITEM), next: valibot.nullable(valibot.string()) });
export type Closed = valibot.InferOutput<typeof CLOSED>;

/** One item a search found that made the cut. */
export const FOUND_ITEM = valibot.object({
    id: valibot.string(),
    /** Every item of its cluster, itself included: what closing it closes. */
    ids: valibot.array(valibot.string()),
    tab: SOURCE_KIND,
    link: valibot.string(),
    title: valibot.string(),
    source: valibot.string(),
    publishedOn: DAY,
    readBy: READ_BY,
});
export type FoundItem = valibot.InferOutput<typeof FOUND_ITEM>;

/**
 * What `GET /api/search` answers, in the reading view's sections and each in the reading view's order: what made the
 * cut, best first; what was left out, by reason; what the user read and what they would not, each latest first. A
 * section holds at most a hundred, and `more` says whether any had more.
 */
export const FOUND = valibot.object({
    items: valibot.array(FOUND_ITEM),
    leftOut: valibot.array(LEFT_OUT),
    read: valibot.array(CLOSED_ITEM),
    skipped: valibot.array(CLOSED_ITEM),
    more: valibot.boolean(),
});
export type Found = valibot.InferOutput<typeof FOUND>;
