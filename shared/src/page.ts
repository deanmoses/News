import * as valibot from 'valibot';
import { RUN_HEALTH } from './runs.ts';
import { ITEM_STATE, SOURCE_KIND } from './vocabulary.ts';

/** Another version of an item's story, linked from its "Also:" line. */
const ALSO = valibot.object({ source: valibot.string(), link: valibot.string(), tab: SOURCE_KIND });

/** One item on the page. */
export const PAGE_ITEM = valibot.object({
    id: valibot.string(),
    /** Every item of its story, itself included, in every tab: what removing it removes. */
    ids: valibot.array(valibot.string()),
    tab: SOURCE_KIND,
    link: valibot.string(),
    title: valibot.string(),
    summary: valibot.string(),
    /** The one line on why it is here. */
    why: valibot.string(),
    source: valibot.string(),
    /** A calendar day, as `2026-12-07`. */
    publishedOn: valibot.string(),
    image: valibot.nullable(valibot.string()),
    /** Where the site's icon is served, when it has one. */
    icon: valibot.nullable(valibot.string()),
    also: valibot.array(ALSO),
});
export type PageItem = valibot.InferOutput<typeof PAGE_ITEM>;

/** What was scored too low to show and the reader has not closed, under one reason for leaving it out. */
const LEFT_OUT = valibot.object({
    reason: valibot.string(),
    items: valibot.array(
        valibot.object({
            id: valibot.string(),
            link: valibot.string(),
            title: valibot.string(),
            source: valibot.string(),
            publishedOn: valibot.string(),
            /** Why it was left out, in a line, or empty. */
            why: valibot.string(),
            /** For a duplicate, the item that covers its story better, when it is still on the page or left out. */
            duplicateOf: valibot.nullable(
                valibot.object({ link: valibot.string(), title: valibot.string(), source: valibot.string() }),
            ),
        }),
    ),
});
export type LeftOut = valibot.InferOutput<typeof LEFT_OUT>;

/**
 * What `GET /api/page` answers: every item the reader could still be shown, best first across all three tabs, and what
 * was left out. The page shows the top of each tab and brings the next ones in as the reader clears those above. `run`
 * is the pipeline's latest run, whose day heads the page; null before there has been one.
 */
export const PAGE = valibot.object({
    items: valibot.array(PAGE_ITEM),
    leftOut: valibot.array(LEFT_OUT),
    run: valibot.nullable(RUN_HEALTH),
});
export type Page = valibot.InferOutput<typeof PAGE>;

const IDS = valibot.pipe(valibot.array(valibot.string()), valibot.minLength(1), valibot.maxLength(50));

/** The body of `PUT /api/item-state`: the reader has read these items, or won't. */
export const MARK_BODY = valibot.object({ ids: IDS, state: ITEM_STATE });
export type MarkBody = valibot.InferOutput<typeof MARK_BODY>;

/** The body of `DELETE /api/item-state`: undo, so the items show again. */
export const UNMARK_BODY = valibot.object({ ids: IDS });
export type UnmarkBody = valibot.InferOutput<typeof UNMARK_BODY>;

/** One item the reader closed, or one story of them: the version they are likeliest to have seen. */
export const CLOSED_ITEM = valibot.object({
    id: valibot.string(),
    /** Every closed item of its story, itself included: what putting it back puts back. */
    ids: valibot.array(valibot.string()),
    link: valibot.string(),
    title: valibot.string(),
    source: valibot.string(),
    /** A calendar day, as `2026-12-07`. */
    publishedOn: valibot.string(),
    state: ITEM_STATE,
    /** When it was closed, as `2026-12-07T12:34:56.789Z`. */
    closedAt: valibot.string(),
});
export type ClosedItem = valibot.InferOutput<typeof CLOSED_ITEM>;

/**
 * What `GET /api/closed` answers: what the reader closed, latest first. `next` is what to ask for `before` to get the
 * ones closed earlier; null when there are none.
 */
export const CLOSED = valibot.object({ items: valibot.array(CLOSED_ITEM), next: valibot.nullable(valibot.string()) });
export type Closed = valibot.InferOutput<typeof CLOSED>;

/** Where an item would be if the reader had not closed it: on the page, left out for scoring too low, or faded off. */
export const STANDING = valibot.picklist(['page', 'leftOut', 'faded']);
export type Standing = valibot.InferOutput<typeof STANDING>;

/** One item a search found. */
export const FOUND_ITEM = valibot.object({
    id: valibot.string(),
    /** Every item of its story, itself included: what closing it closes and putting it back puts back. */
    ids: valibot.array(valibot.string()),
    link: valibot.string(),
    title: valibot.string(),
    source: valibot.string(),
    /** A calendar day, as `2026-12-07`. */
    publishedOn: valibot.string(),
    /** What the reader did with it; null when it is still open. */
    state: valibot.nullable(ITEM_STATE),
    standing: STANDING,
    /** For an item left out, the reason; otherwise empty. */
    reason: valibot.string(),
});
export type FoundItem = valibot.InferOutput<typeof FOUND_ITEM>;

/**
 * What `GET /api/search` answers: the best hundred matches, in the page's spirit: what is on the page first, then what
 * the reader read, then what they would not, then what never reached the page or has left it, each by score. `more`
 * says whether there were more than it answers.
 */
export const FOUND = valibot.object({ items: valibot.array(FOUND_ITEM), more: valibot.boolean() });
export type Found = valibot.InferOutput<typeof FOUND>;
