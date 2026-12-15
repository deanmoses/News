import * as valibot from 'valibot';
import {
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

/** A calendar day, as `2001-06-15`. */
export const DAY = valibot.pipe(valibot.string(), valibot.isoDate());

/** A whole number of at least one. */
export const COUNT = valibot.pipe(valibot.number(), valibot.integer(), valibot.minValue(1));

/** The address of a feed. */
export const FEED_URL = valibot.pipe(valibot.string(), valibot.url(), valibot.regex(/^https?:\/\/./v));

/** A row's id. */
const ID = valibot.pipe(valibot.number(), valibot.integer());

/**
 * A feed the pipeline collects from, or one that was turned down and is kept so that it is not suggested again. The
 * rules that span its fields are the database's own checks on a source.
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
        /** Whether the pipeline collects it. */
        active: valibot.boolean(),
        /** Why it is not collected; null for one that is. */
        inactiveReason: valibot.nullable(FILLED),
        /** The same on every feed of a name, since the scorer is told it once per name. */
        stance: SOURCE_STANCE,
        /** Why the stance, in the reader's words, which the scorer reads; null for a `normal` source. */
        stanceNote: valibot.nullable(FILLED),
        /** A podcast's id in Apple Podcasts, the number after `id` in its address there; null for anything else. */
        applePodcastsId: valibot.nullable(COUNT),
    }),
    valibot.check(
        ({ active, inactiveReason }) => inactiveReason === null || !active,
        'Only an inactive source has a reason for being inactive',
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

/** Something the reader wants to read about. */
export const INTEREST = valibot.object({
    id: ID,
    name: FILLED,
    /** The interest in the reader's own words, which the scorer reads as written. */
    description: FILLED,
    strength: INTEREST_STRENGTH,
    /** The last day the interest counts; null for one with no end. */
    endsOn: valibot.nullable(DAY),
    /** At most this many of its items on the page at once; null for no limit. */
    pageCap: valibot.nullable(COUNT),
    fedBy: INTEREST_FED_BY,
    wants: INTEREST_WANTS,
    /** Anything else worth keeping about the interest, which the scorer is not told. */
    note: valibot.nullable(FILLED),
});
export type Interest = valibot.InferOutput<typeof INTEREST>;

/** A kind of piece the reader does not want shown. */
export const EXCLUSION = valibot.object({ id: ID, name: FILLED, description: FILLED });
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
 * Everything a reader has set: every source, the inactive ones included, in the order they were added, and each list
 * of preferences in the order the scorer is given it.
 */
export const SETTINGS = valibot.object({
    sources: valibot.array(SOURCE),
    interests: valibot.array(INTEREST),
    exclusions: valibot.array(EXCLUSION),
    styleRules: valibot.array(STYLE_RULE),
    examples: valibot.array(EXAMPLE),
});
export type Settings = valibot.InferOutput<typeof SETTINGS>;
