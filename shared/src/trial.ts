import * as valibot from 'valibot';
import { DAY, MOMENT } from './dates.ts';
import { ABOUT, COUNT, KINDS, FILLED, ID } from './settings.ts';
import { EXAMPLE_VERDICT, INTEREST_FED_BY, INTEREST_STRENGTH, INTEREST_WANTS } from './vocabulary.ts';

// A trial: a change to the preferences tried before it is made (deanmoses/News#96). The proposal is the text about
// the reader and each list as they would be, and the trial scores what the reading view could show under it without touching a setting or a live score.

/** A row of a proposed list names the row it is with `id`; one without is new. */
const ROW = {
    id: valibot.optional(
        valibot.pipe(ID, valibot.description('The id of the row this is, for one that stays. A new one has none.')),
    ),
};

const KINDS_MEANT = valibot.pipe(
    KINDS,
    valibot.description(
        'The kinds of item it is for: read for articles, watch for videos, listen for podcasts. null is every kind, as it is for a new one that does not say.',
    ),
);

// What a trial takes for each list. The descriptions are read by a model too: an MCP tool takes these same shapes. A
// field that may be left out has no default here, so that leaving it out of a row that stays can mean leaving it be
// (proposalOf() in api/src/trial/proposal.ts). What a new row gets is in TRIAL_PROPOSAL.

const INTEREST_GIVEN = valibot.strictObject({
    ...ROW,
    name: valibot.pipe(FILLED, valibot.description('A short name, which no other interest has.')),
    description: valibot.pipe(FILLED, valibot.description('What they want to read about, in their own words.')),
    strength: valibot.pipe(
        INTEREST_STRENGTH,
        valibot.description(
            'priority for a standing subject, boost for a narrower or passing one. Not used when there is a text about the person.',
        ),
    ),
    endsOn: valibot.exactOptional(
        valibot.pipe(
            valibot.nullable(DAY),
            valibot.description('The last day it counts, as 2001-06-15; null for one with no end.'),
        ),
    ),
    itemCap: valibot.exactOptional(
        valibot.pipe(
            valibot.nullable(COUNT),
            valibot.description(
                'The most of its items to show at once; null for no limit. Not used when there is a text about the person.',
            ),
        ),
    ),
    fedBy: valibot.exactOptional(
        valibot.pipe(INTEREST_FED_BY, valibot.description('Nothing goes by it yet. Leave it out.')),
    ),
    wants: valibot.exactOptional(
        valibot.pipe(INTEREST_WANTS, valibot.description('Nothing goes by it yet. Leave it out.')),
    ),
    note: valibot.exactOptional(
        valibot.pipe(
            valibot.nullable(FILLED),
            valibot.description('Anything else worth keeping about it, which the scoring is not told.'),
        ),
    ),
    kinds: valibot.exactOptional(KINDS_MEANT),
});

const EXCLUSION_GIVEN = valibot.strictObject({
    ...ROW,
    name: valibot.pipe(FILLED, valibot.description('A short name, which no other exclusion has.')),
    description: valibot.pipe(
        FILLED,
        valibot.description('The kind of coverage to leave out. A bare list of words leaves out too much.'),
    ),
    kinds: valibot.exactOptional(KINDS_MEANT),
});

const STYLE_RULE_GIVEN = valibot.strictObject({
    ...ROW,
    body: valibot.pipe(FILLED, valibot.description('A rule about voice, tone or balance.')),
});

const EXAMPLE_GIVEN = valibot.strictObject({
    ...ROW,
    title: valibot.exactOptional(
        valibot.pipe(FILLED, valibot.description("The piece's title. A collected item's own is used without it.")),
    ),
    verdict: EXAMPLE_VERDICT,
    note: valibot.exactOptional(
        valibot.pipe(valibot.nullable(FILLED), valibot.description('What about the piece earned the verdict.')),
    ),
    itemId: valibot.exactOptional(
        valibot.pipe(
            valibot.nullable(valibot.string()),
            valibot.description('The id of the collected item it is, when it is one.'),
        ),
    ),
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
            valibot.description('Who the person is as a reader, in plain English; null to take the text away.'),
        ),
    ),
    interests: valibot.optional(
        valibot.pipe(valibot.array(INTEREST_GIVEN), valibot.description('What they like, most liked first.')),
    ),
    exclusions: valibot.optional(
        valibot.pipe(
            valibot.array(EXCLUSION_GIVEN),
            valibot.description('What they want left out, the most disliked last.'),
        ),
    ),
    styleRules: valibot.optional(
        valibot.pipe(
            valibot.array(STYLE_RULE_GIVEN),
            valibot.description('Rules of style. Not used when there is a text about the person.'),
        ),
    ),
    examples: valibot.optional(
        valibot.pipe(
            valibot.array(EXAMPLE_GIVEN),
            valibot.description('Pieces they liked or did not. Not used when there is a text about the person.'),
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
    interests: valibot.optional(
        valibot.array(
            valibot.object({
                ...INTEREST_GIVEN.entries,
                endsOn: valibot.optional(valibot.nullable(DAY), null),
                itemCap: valibot.optional(valibot.nullable(COUNT), null),
                fedBy: valibot.optional(INTEREST_FED_BY, 'feeds'),
                wants: valibot.optional(INTEREST_WANTS, 'trickle'),
                note: valibot.optional(valibot.nullable(FILLED), null),
                kinds: valibot.optional(KINDS, null),
            }),
        ),
    ),
    exclusions: valibot.optional(
        valibot.array(valibot.object({ ...EXCLUSION_GIVEN.entries, kinds: valibot.optional(KINDS, null) })),
    ),
    styleRules: valibot.optional(valibot.array(valibot.object(STYLE_RULE_GIVEN.entries))),
    examples: valibot.optional(
        valibot.array(
            valibot.object({
                ...EXAMPLE_GIVEN.entries,
                title: FILLED,
                note: valibot.optional(valibot.nullable(FILLED), null),
                itemId: valibot.optional(valibot.nullable(valibot.string()), null),
            }),
        ),
    ),
});
export type TrialProposal = valibot.InferOutput<typeof TRIAL_PROPOSAL>;

/** What the scorer made of an item: under the live preferences, or under a trial's. */
const JUDGMENT = valibot.object({
    score: valibot.number(),
    /** `keep`, or the reason it is left out. */
    category: valibot.string(),
    /** One line on what the piece is about. A reader on the former prompt gets why it was left out instead, where it was. */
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
