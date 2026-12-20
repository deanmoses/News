import * as valibot from 'valibot';
import { DAY, MOMENT } from './dates.ts';
import { SOURCE_KIND } from './vocabulary.ts';
import { ABOUT, DISLIKE_EDIT, DISLIKE_ROW, FILLED, ID, LIKE_EDIT, LIKE_ROW } from './settings.ts';

// A trial: a change to the preferences tried before it is made (deanmoses/News#96). The proposal is the text about
// the user and each list as they would be, and the trial scores what the reading view could show under it without touching a setting or a live score.

/** A row of a proposed list names the row it is with `id`; one without is new. */
const ROW = {
    id: valibot.optional(
        valibot.pipe(ID, valibot.description('The id of the row this is, for one that stays. A new one has none.')),
    ),
};

// What a trial takes for each list, and what saving one row outright takes over MCP. The descriptions are read by a model too: an MCP tool takes these same shapes. A
// field that may be left out has no default here, so that leaving it out of a row that stays can mean leaving it be
// (proposalOf() in api/src/trial/proposal.ts). What a new row gets is in TRIAL_PROPOSAL.

const { name: LIKE_NAME, description: LIKE_DESCRIPTION } = LIKE_ROW;
export const LIKE_GIVEN = valibot.strictObject({
    ...ROW,
    ...LIKE_EDIT,
    name: LIKE_NAME,
    description: LIKE_DESCRIPTION,
});

const { name: DISLIKE_NAME, description: DISLIKE_DESCRIPTION } = DISLIKE_ROW;
export const DISLIKE_GIVEN = valibot.strictObject({
    ...ROW,
    ...DISLIKE_EDIT,
    name: DISLIKE_NAME,
    description: DISLIKE_DESCRIPTION,
});

/**
 * What `POST /api/trial` takes: what the trial changes and why it is being tried. Each list is the whole list as it
 * would be, in its order: a row with an `id` is that row, and keeps what it has of any field it leaves out; a row
 * without one is new; and a row of the list that is not there is removed. A list that is not given stays as it is, and
 * so does the text. One that proposes nothing tries the preferences as they are.
 */
export const TRIAL_BODY = valibot.strictObject({
    about: valibot.optional(
        valibot.pipe(
            ABOUT,
            valibot.description('Who the person is and how they read, in plain English; null to take the text away.'),
        ),
    ),
    likes: valibot.optional(
        valibot.pipe(valibot.array(LIKE_GIVEN), valibot.description('What they like, most liked first.')),
    ),
    dislikes: valibot.optional(
        valibot.pipe(
            valibot.array(DISLIKE_GIVEN),
            valibot.description('What they want left out, the most disliked last.'),
        ),
    ),
    /** The preview shows it, and accepting makes it the changes' `why`. */
    note: valibot.pipe(FILLED, valibot.description('What is being tried, in a few words, shown over the preview.')),
});
export type TrialBody = valibot.InferOutput<typeof TRIAL_BODY>;

/**
 * A proposal as a trial keeps it: what was given, with every field of every row said. The defaults are what a new row
 * gets for a field it leaves out.
 */
export const TRIAL_PROPOSAL = valibot.object({
    about: valibot.optional(ABOUT),
    likes: valibot.optional(valibot.array(valibot.object({ ...ROW, ...LIKE_ROW }))),
    dislikes: valibot.optional(valibot.array(valibot.object({ ...ROW, ...DISLIKE_ROW }))),
});
export type TrialProposal = valibot.InferOutput<typeof TRIAL_PROPOSAL>;

/** What the scorer made of an item: under the live preferences, or under a trial's. */
const JUDGMENT = valibot.object({
    score: valibot.number(),
    /** `keep`, or the reason it is left out. */
    category: valibot.string(),
    /** One line on what the piece is about. */
    reason: valibot.string(),
});

/** An item that stands differently under a trial. */
const COMPARED = valibot.object({
    id: valibot.string(),
    tab: SOURCE_KIND,
    link: valibot.string(),
    title: valibot.string(),
    source: valibot.string(),
    publishedOn: DAY,
    now: JUDGMENT,
    trial: JUDGMENT,
});
export type Compared = valibot.InferOutput<typeof COMPARED>;

/**
 * What a trial would change of the reading view. Scoring one prompt twice already moves about one item in five of those
 * near the cut, so a few of `joins` and `leaves` are not the proposal's doing.
 */
export const COMPARISON = valibot.object({
    /** How many items make the cut now, and how many would. */
    madeCut: valibot.object({ now: valibot.number(), trial: valibot.number() }),
    /** What makes the cut under the trial and not now, the best scored first. */
    joins: valibot.array(COMPARED),
    /** What makes the cut now and not under the trial, the best scored now first. */
    leaves: valibot.array(COMPARED),
    /** What makes the cut both ways with scores at least ten apart, the largest change first. */
    moved: valibot.array(COMPARED),
    /**
     * The same changes as the trial's own page lists them, an item in one list at most. What makes the cut now and
     * that the trial would leave out for a dislike, which `trial.category` names, the best scored now first.
     */
    nowLeftOut: valibot.array(COMPARED),
    /** What a dislike leaves out now, which `now.category` names, and that would make the cut, the best scored first. */
    noLongerLeftOut: valibot.array(COMPARED),
    /**
     * Of the rest that makes the cut either way, the few whose scores are furthest apart, at least ten, the largest
     * change first: those that would score more, and those that would score less.
     */
    movedUp: valibot.array(COMPARED),
    movedDown: valibot.array(COMPARED),
});
export type Comparison = valibot.InferOutput<typeof COMPARISON>;

/** How a trial stands: `scoring` until every item has been asked about; `failed` when that stopped, or scored nothing. */
export const TRIAL_STATE = valibot.picklist(['scoring', 'ready', 'failed']);

/** What `GET /api/trial` answers, as does starting one. */
export const TRIAL = valibot.object({
    id: ID,
    state: TRIAL_STATE,
    startedAt: MOMENT,
    /** Null only for a trial from before a note was needed. */
    note: valibot.nullable(valibot.string()),
    proposal: TRIAL_PROPOSAL,
    /** Why it failed, when it did. */
    error: valibot.nullable(valibot.string()),
    /** How many items it scored, and how many it meant to and did not; null while it scores. */
    scored: valibot.nullable(valibot.number()),
    unscored: valibot.nullable(valibot.number()),
    /** Why each request to the scoring model that scored nothing did so. */
    stopped: valibot.array(valibot.string()),
    /** Null until it is `ready`. */
    comparison: valibot.nullable(COMPARISON),
});
export type Trial = valibot.InferOutput<typeof TRIAL>;
