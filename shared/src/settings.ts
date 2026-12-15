import * as valibot from 'valibot';
import { DAY, MOMENT } from './dates.ts';
import {
    CHANGE_SUBJECT,
    CHANGE_VIA,
    EXAMPLE_VERDICT,
    INTEREST_FED_BY,
    INTEREST_STRENGTH,
    INTEREST_WANTS,
    SOURCE_CADENCE,
    SOURCE_KIND,
    SOURCE_STANCE,
} from './vocabulary.ts';

// The reader's settings: the sources the pipeline collects from and the preferences the scorer is told. Each field is
// described here once, and what answers `GET /api/settings`, what an operation that changes a setting takes and what
// the settings backup holds are all built from these.

/** Text with something in it, its edges trimmed. */
export const FILLED = valibot.pipe(valibot.string(), valibot.trim(), valibot.nonEmpty());

/** A whole number of at least one. */
export const COUNT = valibot.pipe(valibot.number(), valibot.integer(), valibot.minValue(1));

/** The address of a feed. */
export const FEED_URL = valibot.pipe(valibot.string(), valibot.url(), valibot.regex(/^https?:\/\/./v));

/** A row's id. */
export const ID = valibot.pipe(valibot.number(), valibot.integer());

/**
 * A feed as one reader has it: one they follow, one they turned down, kept so that it is not suggested again, or one
 * only other readers follow. Its name, address, kind, cadence and Apple Podcasts id are everyone's, the rest is the
 * reader's own. The rules that span its fields are the database's own checks.
 */
export const SOURCE = valibot.pipe(
    valibot.object({
        id: ID,
        /** The name shown beside each item. Several feeds can share one, as the sections of one magazine do. */
        name: FILLED,
        feedUrl: FEED_URL,
        kind: SOURCE_KIND,
        /** How often it publishes; when in doubt, the slower. */
        cadence: SOURCE_CADENCE,
        /** Whether the reader follows it. The pipeline collects what anyone follows. */
        active: valibot.boolean(),
        /** Why the reader does not follow it; null for one they do, and for one they have said nothing of. */
        inactiveReason: valibot.nullable(FILLED),
        /** Set on every feed the reader has of a name at once, since the scorer is told it once per name. */
        stance: SOURCE_STANCE,
        /** Why the stance, in the reader's words, which the scorer reads; null for a `normal` source. */
        stanceNote: valibot.nullable(FILLED),
        /** A podcast's id in Apple Podcasts, the number after `id` in its address there; null for anything else. */
        applePodcastsId: valibot.nullable(COUNT),
    }),
    valibot.check(
        ({ active, inactiveReason }) => inactiveReason === null || !active,
        'Only a source that is not followed has a reason for it',
    ),
    valibot.check(
        ({ stance, stanceNote }) => stanceNote === null || stance !== 'normal',
        'Only a source whose stance is not normal has a note on it',
    ),
    valibot.check(
        ({ kind, applePodcastsId }) => applePodcastsId === null || kind === 'listen',
        'Only a podcast has an id in Apple Podcasts',
    ),
);
export type Source = valibot.InferOutput<typeof SOURCE>;

/**
 * What the scorer is told of the reader before their lists: who they are as a reader and how they mean to be served, in
 * plain English. Null when they have said nothing.
 */
export const ABOUT = valibot.nullable(FILLED);

/** The kinds of item an interest or an exclusion is for; null for every kind. A backup from before they could be for some has none. */
export const KINDS = valibot.nullable(
    valibot.pipe(
        valibot.array(SOURCE_KIND),
        valibot.minLength(1, 'Name a kind, or give null for every kind'),
        valibot.checkItems((kind, index, kinds) => kinds.indexOf(kind) === index, 'A kind is named twice'),
    ),
);

/** Something the reader wants to read about. */
export const INTEREST = valibot.object({
    id: ID,
    name: FILLED,
    /** The interest in the reader's own words, which the scorer reads as written. */
    description: FILLED,
    strength: INTEREST_STRENGTH,
    /** The last day the interest counts; null for one with no end. */
    endsOn: valibot.nullable(DAY),
    /** At most this many of its items are to make the cut at once; null for no limit. */
    itemCap: valibot.nullable(COUNT),
    fedBy: INTEREST_FED_BY,
    wants: INTEREST_WANTS,
    /** Anything else worth keeping about the interest, which the scorer is not told. */
    note: valibot.nullable(FILLED),
    kinds: valibot.optional(KINDS, null),
});
export type Interest = valibot.InferOutput<typeof INTEREST>;

/** A kind of piece the reader does not want shown. */
export const EXCLUSION = valibot.object({
    id: ID,
    name: FILLED,
    description: FILLED,
    kinds: valibot.optional(KINDS, null),
});
export type Exclusion = valibot.InferOutput<typeof EXCLUSION>;

/** A rule about voice, tone or balance. */
export const STYLE_RULE = valibot.object({ id: ID, body: FILLED });
export type StyleRule = valibot.InferOutput<typeof STYLE_RULE>;

/** A piece the reader liked or disliked, to show the scorer what is meant. */
export const EXAMPLE = valibot.object({
    id: ID,
    title: FILLED,
    verdict: EXAMPLE_VERDICT,
    /** What about the piece earned the verdict. */
    note: valibot.nullable(FILLED),
    /** The collected item the example is, when it is one. */
    itemId: valibot.nullable(valibot.string()),
});
export type Example = valibot.InferOutput<typeof EXAMPLE>;

/**
 * Everything a reader has set: every source, the ones they do not follow included, in the order they were added, the
 * text about them, and each list of preferences in the order the scorer is given it.
 */
export const SETTINGS = valibot.object({
    sources: valibot.array(SOURCE),
    /** A backup from before there was such a text has none. */
    about: valibot.optional(ABOUT, null),
    interests: valibot.array(INTEREST),
    exclusions: valibot.array(EXCLUSION),
    styleRules: valibot.array(STYLE_RULE),
    examples: valibot.array(EXAMPLE),
});
export type Settings = valibot.InferOutput<typeof SETTINGS>;

/** Why a change is made, in the words of whoever makes it. Every operation that changes a setting takes one, but for turning a source off, whose `reason` is it. */
const WHY = valibot.optional(FILLED);

// What each operation on a source takes. An operation does one thing, so that each can say what it refuses, and a key
// it does not know is refused instead of dropped.

/**
 * Adds a source, which the reader then follows; with `inactiveReason`, one they considered and turned down. A feed
 * another reader added already keeps the name, kind and cadence it has.
 */
export const ADD_SOURCE_BODY = valibot.strictObject({
    name: FILLED,
    feedUrl: FEED_URL,
    kind: SOURCE_KIND,
    cadence: SOURCE_CADENCE,
    applePodcastsId: valibot.optional(COUNT),
    inactiveReason: valibot.optional(FILLED),
    why: WHY,
});
export type AddSourceBody = valibot.InferOutput<typeof ADD_SOURCE_BODY>;

export const SOURCE_NAME_BODY = valibot.strictObject({ name: FILLED, why: WHY });
export const SOURCE_KIND_BODY = valibot.strictObject({ kind: SOURCE_KIND, why: WHY });
export const SOURCE_CADENCE_BODY = valibot.strictObject({ cadence: SOURCE_CADENCE, why: WHY });
export const SOURCE_APPLE_BODY = valibot.strictObject({ applePodcastsId: COUNT, why: WHY });
/** Stops following a source, or turns it down. The reason is kept on the source, so that it is not suggested again. */
export const SOURCE_INACTIVE_BODY = valibot.strictObject({ reason: FILLED });
/** Sets a stance that is not `normal`; deleting the stance is how a source goes back to normal. */
export const SOURCE_STANCE_BODY = valibot.strictObject({
    stance: valibot.picklist(['favourite', 'exempt']),
    stanceNote: valibot.optional(FILLED),
    why: WHY,
});
/** What an operation that only undoes takes: turning a source back on, or clearing a stance or an Apple Podcasts id. */
export const WHY_BODY = valibot.strictObject({ why: WHY });

/** Sets the text about the reader; deleting it takes it away. */
export const ABOUT_BODY = valibot.strictObject({ about: FILLED, why: WHY });

// What each operation on a list of preferences takes. An edit takes any of the row's fields and leaves the rest as they
// are; null clears a field that can be empty.

export const ADD_INTEREST_BODY = valibot.strictObject({
    name: FILLED,
    description: FILLED,
    strength: INTEREST_STRENGTH,
    endsOn: valibot.optional(DAY),
    itemCap: valibot.optional(COUNT),
    fedBy: valibot.optional(INTEREST_FED_BY, 'feeds'),
    wants: valibot.optional(INTEREST_WANTS, 'trickle'),
    note: valibot.optional(FILLED),
    kinds: valibot.optional(KINDS, null),
    why: WHY,
});
export const EDIT_INTEREST_BODY = valibot.strictObject({
    name: valibot.exactOptional(FILLED),
    description: valibot.exactOptional(FILLED),
    strength: valibot.exactOptional(INTEREST_STRENGTH),
    endsOn: valibot.exactOptional(valibot.nullable(DAY)),
    itemCap: valibot.exactOptional(valibot.nullable(COUNT)),
    fedBy: valibot.exactOptional(INTEREST_FED_BY),
    wants: valibot.exactOptional(INTEREST_WANTS),
    note: valibot.exactOptional(valibot.nullable(FILLED)),
    kinds: valibot.exactOptional(KINDS),
    why: WHY,
});

export const ADD_EXCLUSION_BODY = valibot.strictObject({
    name: FILLED,
    description: FILLED,
    kinds: valibot.optional(KINDS, null),
    why: WHY,
});
export const EDIT_EXCLUSION_BODY = valibot.strictObject({
    name: valibot.exactOptional(FILLED),
    description: valibot.exactOptional(FILLED),
    kinds: valibot.exactOptional(KINDS),
    why: WHY,
});

export const STYLE_RULE_BODY = valibot.strictObject({ body: FILLED, why: WHY });

/** Adds an example. One that is a collected item names it as `itemId`, and may leave its title to be the item's. */
export const ADD_EXAMPLE_BODY = valibot.strictObject({
    title: valibot.optional(FILLED),
    verdict: EXAMPLE_VERDICT,
    note: valibot.optional(FILLED),
    itemId: valibot.optional(valibot.string()),
    why: WHY,
});
export const EDIT_EXAMPLE_BODY = valibot.strictObject({
    title: valibot.exactOptional(FILLED),
    verdict: valibot.exactOptional(EXAMPLE_VERDICT),
    note: valibot.exactOptional(valibot.nullable(FILLED)),
    why: WHY,
});

/** Puts a list in a new order: the id of every row of the list, each once. */
export const ORDER_BODY = valibot.strictObject({ ids: valibot.array(ID), why: WHY });

/** One change to the settings: what changed, who was acting and why. */
export const SETTINGS_CHANGE = valibot.object({
    id: ID,
    at: MOMENT,
    /** The reader whose settings changed; null for a change the pipeline or a restore made. */
    reader: valibot.nullable(valibot.string()),
    via: CHANGE_VIA,
    /** The name of the access token it came in with, when it came in with one. */
    tokenName: valibot.nullable(valibot.string()),
    /** The operation's name, such as `source.turn_off` or `interest.edit`. */
    operation: valibot.string(),
    subject: CHANGE_SUBJECT,
    /** Which row; null when the change is to a whole list or to everything. */
    subjectId: valibot.nullable(ID),
    /** The row's fields before and after: no `before` for an addition, no `after` for a removal. */
    before: valibot.nullable(valibot.unknown()),
    after: valibot.nullable(valibot.unknown()),
    /** Why, in the words of whoever made it. */
    why: valibot.nullable(valibot.string()),
});
export type SettingsChange = valibot.InferOutput<typeof SETTINGS_CHANGE>;

/**
 * What `GET /api/settings/changes` answers: changes, the latest first, and the `before` that asks for the ones earlier.
 */
export const SETTINGS_CHANGES = valibot.object({
    changes: valibot.array(SETTINGS_CHANGE),
    next: valibot.nullable(ID),
});
export type SettingsChanges = valibot.InferOutput<typeof SETTINGS_CHANGES>;
