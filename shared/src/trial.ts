import * as valibot from 'valibot';
import { DAY, MOMENT } from './dates.ts';
import { ABOUT, COUNT, FILLED, ID } from './settings.ts';
import { EXAMPLE_VERDICT, INTEREST_FED_BY, INTEREST_STRENGTH, INTEREST_WANTS } from './vocabulary.ts';

// A trial: a change to the preferences tried before it is made (deanmoses/News#96). The proposal is the text about
// the reader and each list as they would be, and the trial scores what the reading view could show under it without touching a setting or a live score.

/** A row of a proposed list names the row it is with `id`; one without is new. */
const ROW = { id: valibot.optional(ID) };

/** An interest as proposed, in the shape `GET /api/settings` answers one; what an addition may leave out, it may. */
const PROPOSED_INTEREST = valibot.strictObject({
    ...ROW,
    name: FILLED,
    description: FILLED,
    strength: INTEREST_STRENGTH,
    endsOn: valibot.optional(valibot.nullable(DAY), null),
    itemCap: valibot.optional(valibot.nullable(COUNT), null),
    fedBy: valibot.optional(INTEREST_FED_BY, 'feeds'),
    wants: valibot.optional(INTEREST_WANTS, 'trickle'),
    note: valibot.optional(valibot.nullable(FILLED), null),
});

const PROPOSED_EXCLUSION = valibot.strictObject({ ...ROW, name: FILLED, description: FILLED });

const PROPOSED_STYLE_RULE = valibot.strictObject({ ...ROW, body: FILLED });

/** A new example that is a collected item names it as `itemId`, and may leave its title to be the item's. */
const PROPOSED_EXAMPLE = valibot.strictObject({
    ...ROW,
    title: valibot.optional(FILLED),
    verdict: EXAMPLE_VERDICT,
    note: valibot.optional(valibot.nullable(FILLED), null),
    itemId: valibot.optional(valibot.nullable(valibot.string()), null),
});

/**
 * What a trial changes: the text about the reader, which null takes away, and any of the lists, each the whole list as it would be, in its order: a row with an `id` is that row, edited
 * or not, a row without one is new, and a row of the list that is not there is removed. A list that is not given stays
 * as it is, and so does the text.
 */
const PROPOSAL = {
    about: valibot.optional(ABOUT),
    interests: valibot.optional(valibot.array(PROPOSED_INTEREST)),
    exclusions: valibot.optional(valibot.array(PROPOSED_EXCLUSION)),
    styleRules: valibot.optional(valibot.array(PROPOSED_STYLE_RULE)),
    examples: valibot.optional(valibot.array(PROPOSED_EXAMPLE)),
};

/**
 * How the scoring model is asked: `single`, each item in a request of its own under a prompt written for that, or
 * `batches`, thirty items to a request under the prompt the daily run used until December 2026.
 */
export const TRIAL_SCORING = valibot.picklist(['batches', 'single']);
export type TrialScoring = valibot.InferOutput<typeof TRIAL_SCORING>;

/**
 * How the daily run scores, and so how a trial does unless it says otherwise. A trial scored the other way is a
 * comparison of the two ways and cannot be accepted: its scores would not be those of what is scored next.
 */
export const DAILY_SCORING: TrialScoring = 'single';

/**
 * What `POST /api/trial` takes: the proposal, why it is being tried, and how to score it, which is as the daily run
 * does unless it says. One that proposes nothing tries the preferences as they are.
 */
export const TRIAL_BODY = valibot.strictObject({
    ...PROPOSAL,
    note: valibot.optional(FILLED),
    scoring: valibot.optional(TRIAL_SCORING),
});
export type TrialBody = valibot.InferOutput<typeof TRIAL_BODY>;

/** A proposal as a trial keeps it: every example with its title. */
export const TRIAL_PROPOSAL = valibot.object({
    ...PROPOSAL,
    examples: valibot.optional(valibot.array(valibot.object({ ...PROPOSED_EXAMPLE.entries, title: FILLED }))),
});
export type TrialProposal = valibot.InferOutput<typeof TRIAL_PROPOSAL>;

/** What the scorer made of an item: under the live preferences, or under a trial's. */
const JUDGMENT = valibot.object({
    score: valibot.number(),
    /** `keep`, or the reason it is left out. */
    category: valibot.string(),
    /** One line on what the piece offers, or on why it was left out. */
    reason: valibot.string(),
});

/** An item that stands differently under a trial. */
const COMPARED = valibot.object({
    id: valibot.string(),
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
});
export type Comparison = valibot.InferOutput<typeof COMPARISON>;

/** What `GET /api/trial` answers, as does starting one. */
export const TRIAL = valibot.object({
    id: ID,
    /** `scoring` until every item has been asked about; `failed` when that stopped, or scored nothing. */
    state: valibot.picklist(['scoring', 'ready', 'failed']),
    startedAt: MOMENT,
    note: valibot.nullable(valibot.string()),
    proposal: TRIAL_PROPOSAL,
    /** Why it failed, when it did. */
    error: valibot.nullable(valibot.string()),
    /** How many items it scored, and how many it meant to and did not; null while it scores. */
    scored: valibot.nullable(valibot.number()),
    unscored: valibot.nullable(valibot.number()),
    /** How it was scored; null while it scores. */
    scoring: valibot.nullable(TRIAL_SCORING),
    /** Why each request to the scoring model that scored nothing did so. */
    stopped: valibot.array(valibot.string()),
    /** Null until it is `ready`. */
    comparison: valibot.nullable(COMPARISON),
});
export type Trial = valibot.InferOutput<typeof TRIAL>;
