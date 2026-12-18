import * as valibot from 'valibot';
import { DAY, MOMENT } from './dates.ts';
import { CHANGE_SUBJECT, CHANGE_VIA, SOURCE_CADENCE, SOURCE_KIND, SOURCE_PRIORITY } from './vocabulary.ts';

// The user's settings: the sources the pipeline collects from and the preferences the scorer is told. Each field is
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

/** What a source is, for a user who does not know it. It has one line to itself, so it is short. */
export const SOURCE_DESCRIPTION = valibot.pipe(
    FILLED,
    valibot.maxLength(80, 'A description is at most 80 characters'),
    valibot.regex(/^.*$/v, 'A description is one line'),
);

/**
 * A feed as one user has it: one they follow, one they turned down, kept so that it is not suggested again, or one
 * only other users follow. Its name, address, kind, cadence, Apple Podcasts id and description are everyone's, the
 * rest is the user's own. The rules that span its fields are the database's own checks.
 */
export const SOURCE = valibot.pipe(
    valibot.object({
        id: ID,
        /** The publication's name, shown beside each item. Its feeds share it, as the sections of a magazine do. */
        name: FILLED,
        /** Which part of the publication it is, in the publication's own word; null for the whole. An old backup has none. */
        section: valibot.optional(valibot.nullable(FILLED), null),
        feedUrl: FEED_URL,
        kind: SOURCE_KIND,
        /** How often it publishes; when in doubt, the slower. */
        cadence: SOURCE_CADENCE,
        /** Whether the user follows it. The pipeline collects what anyone follows. */
        active: valibot.boolean(),
        /** Why the user does not follow it; null for one they do, and for one they have said nothing of. */
        inactiveReason: valibot.nullable(FILLED),
        /** How much the user favors it, which it keeps while they do not follow it. */
        priority: SOURCE_PRIORITY,
        /** A podcast's id in Apple Podcasts, the number after `id` in its address there; null for anything else. */
        applePodcastsId: valibot.nullable(COUNT),
        /** What it is, in a few words; null until someone says. A backup from before there was one has none. */
        description: valibot.optional(valibot.nullable(FILLED), null),
    }),
    valibot.check(
        ({ active, inactiveReason }) => inactiveReason === null || !active,
        'Only a source that is not followed has a reason for it',
    ),
    valibot.check(
        ({ kind, applePodcastsId }) => applePodcastsId === null || kind === 'listen',
        'Only a podcast has an id in Apple Podcasts',
    ),
);
export type Source = valibot.InferOutput<typeof SOURCE>;

/**
 * What a source is called where its sections are told apart: "The Daily: Europe", or the publication's name alone for a
 * feed of the whole of it.
 */
export function titleOf({ name, section }: Pick<Source, 'name' | 'section'>): string {
    return section === null ? name : `${name}: ${section}`;
}

/**
 * What to call a feed whose own name may be taken. One that a feed of another site has, as "Blog" may be, is told apart by its
 * site, "Blog (canal.example)", and one that a feed of the same site has by where on it the feed is.
 *
 * @param called - The addresses of the feeds that go by a name already.
 */
export function toldApart(name: string, feedUrl: string, called: (name: string) => readonly string[]): string {
    const taken = called(name);
    if (taken.length === 0) {
        return name;
    }
    const site = siteName(feedUrl);
    const bySite = `${name} (${site})`;
    return taken.some((other) => siteName(other) === site) || called(bySite).length > 0
        ? `${name} (${site}${new URL(feedUrl).pathname.replace(/\/$/v, '')})`
        : bySite;
}

/** The host of an address, without its `www`. */
export function siteName(address: string): string {
    return new URL(address).hostname.replace(/^w{3}\./v, '');
}

/**
 * What the scorer is told of the user before their lists: who they are, how they read and how they mean to be served, in
 * plain English. Null when they have said nothing.
 */
export const ABOUT = valibot.nullable(FILLED);

// The rows of the two lists of preferences. Each field is said once, with what a model that proposes one is told of it:
// what a list holds, what a new row gives, what an edit takes and what a trial takes (trial.ts) are made of these. The
// columns that keep them are in api/src/db/schema.ts.

type Fields = Record<string, valibot.GenericSchema>;

/** `fields` with each one free to be left out, which an edit takes to mean leaving it as it is. */
function editing<Given extends Fields>(
    fields: Given,
): { [Field in keyof Given]: valibot.ExactOptionalSchema<Given[Field], undefined> };
function editing(fields: Fields): Fields {
    return Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, valibot.exactOptional(field)]));
}

/** The kinds of item a like or a dislike is for; null for every kind. */
const KINDS = valibot.pipe(
    valibot.nullable(
        valibot.pipe(
            valibot.array(SOURCE_KIND),
            valibot.minLength(1, 'Name a kind, or give null for every kind'),
            valibot.checkItems((kind, index, kinds) => kinds.indexOf(kind) === index, 'A kind is named twice'),
        ),
    ),
    valibot.description(
        'The kinds of story it is for: read for articles, watch for videos, listen for podcasts. null is every kind, as it is for a new one that does not say.',
    ),
);

const DISLIKE_FIELDS = {
    name: valibot.pipe(FILLED, valibot.description('A short name, which no other dislike has.')),
    description: valibot.pipe(
        FILLED,
        valibot.description('The kind of coverage to leave out. A bare list of words leaves out too much.'),
    ),
    kinds: KINDS,
};

const LIKE_FIELDS = {
    name: valibot.pipe(FILLED, valibot.description('A short name, which no other like has.')),
    /** In the user's own words, which the scorer reads as written. */
    description: valibot.pipe(FILLED, valibot.description('What they want to read about, in their own words.')),
    endsOn: valibot.pipe(
        valibot.nullable(DAY),
        valibot.description('The last day it counts, as 2001-06-15; null for one with no end.'),
    ),
    note: valibot.pipe(
        valibot.nullable(FILLED),
        valibot.description('Anything else worth keeping about it, which the scoring is not told.'),
    ),
    kinds: KINDS,
};

/** The fields of a whole row, with what one has that does not say: a new row, or one in a backup from before the field. */
export const DISLIKE_ROW = { ...DISLIKE_FIELDS, kinds: valibot.optional(DISLIKE_FIELDS.kinds, null) };
export const LIKE_ROW = {
    ...LIKE_FIELDS,
    endsOn: valibot.optional(LIKE_FIELDS.endsOn, null),
    note: valibot.optional(LIKE_FIELDS.note, null),
    kinds: valibot.optional(LIKE_FIELDS.kinds, null),
};

/** The fields of an edit. */
export const DISLIKE_EDIT = editing(DISLIKE_FIELDS);
export const LIKE_EDIT = editing(LIKE_FIELDS);

/** Something the user wants to read about. */
const LIKE = valibot.object({ id: ID, ...LIKE_ROW });
export type Like = valibot.InferOutput<typeof LIKE>;

/** A kind of piece the user does not want shown. */
const DISLIKE = valibot.object({ id: ID, ...DISLIKE_ROW });
export type Dislike = valibot.InferOutput<typeof DISLIKE>;

/**
 * Everything a user has set: every source, the ones they do not follow included, in the order they were added, the
 * text about them, and each list of preferences in the order the scorer is given it.
 */
export const SETTINGS = valibot.object({
    sources: valibot.array(SOURCE),
    /** A backup from before there was such a text has none. */
    about: valibot.optional(ABOUT, null),
    likes: valibot.array(LIKE),
    dislikes: valibot.array(DISLIKE),
});
export type Settings = valibot.InferOutput<typeof SETTINGS>;

/** Why a change is made, in the words of whoever makes it. Every operation that changes a setting takes one, but for turning a source off, whose `reason` is it. */
const WHY = valibot.optional(FILLED);

// What each operation on a source takes. An operation does one thing, so that each can say what it refuses, and a key
// it does not know is refused instead of dropped.

/**
 * Adds a source, which the user then follows; with `inactiveReason`, one they considered and turned down; with
 * `following` false, one for others to follow, which they say nothing of themselves. A feed another user added already
 * keeps the name, section, kind, cadence and description it has.
 */
export const ADD_SOURCE_BODY = valibot.strictObject({
    name: FILLED,
    section: valibot.optional(FILLED),
    feedUrl: FEED_URL,
    kind: SOURCE_KIND,
    cadence: SOURCE_CADENCE,
    applePodcastsId: valibot.optional(COUNT),
    description: valibot.optional(SOURCE_DESCRIPTION),
    inactiveReason: valibot.optional(FILLED),
    following: valibot.optional(valibot.boolean()),
    why: WHY,
});
export type AddSourceBody = valibot.InferOutput<typeof ADD_SOURCE_BODY>;

/**
 * How many sources can be added at once. Bringing in their news costs about 15 cents for this many, and 65 at the most.
 * The limit on subrequests in `api/wrangler.jsonc` is set for it.
 */
export const ADD_SOURCES_MAX = 200;
/** Adds the sources that `POST /api/sources/find` found for an import, which the user then follows. */
export const ADD_SOURCES_BODY = valibot.strictObject({
    sources: valibot.pipe(
        valibot.array(valibot.omit(ADD_SOURCE_BODY, ['inactiveReason', 'following', 'why'])),
        valibot.minLength(1),
        valibot.maxLength(ADD_SOURCES_MAX),
    ),
});

/** Says what a feed is called: its publication and, for a part of one, which. Without a section it is the whole. */
export const SOURCE_NAME_BODY = valibot.strictObject({ name: FILLED, section: valibot.optional(FILLED), why: WHY });
export const SOURCE_KIND_BODY = valibot.strictObject({ kind: SOURCE_KIND, why: WHY });
export const SOURCE_CADENCE_BODY = valibot.strictObject({ cadence: SOURCE_CADENCE, why: WHY });
export const SOURCE_APPLE_BODY = valibot.strictObject({ applePodcastsId: COUNT, why: WHY });
export const SOURCE_DESCRIPTION_BODY = valibot.strictObject({ description: SOURCE_DESCRIPTION, why: WHY });
/** Says where the feed of a source has moved to. */
export const SOURCE_ADDRESS_BODY = valibot.strictObject({ feedUrl: FEED_URL, why: WHY });
/** Stops following a source, or turns it down. The reason is kept on the source, so that it is not suggested again. */
export const SOURCE_INACTIVE_BODY = valibot.strictObject({ reason: FILLED });
/** Sets a priority that is not `normal`; deleting the priority is how a source goes back to normal. */
export const SOURCE_PRIORITY_BODY = valibot.strictObject({
    priority: valibot.picklist(['favorite', 'always shown']),
    why: WHY,
});
/** What an operation that needs nothing more takes: following a source or stopping, or clearing a priority or an Apple Podcasts id. */
export const WHY_BODY = valibot.strictObject({ why: WHY });

/** Sets the text about the user; deleting it takes it away. */
export const ABOUT_BODY = valibot.strictObject({ about: FILLED, why: WHY });

// What each operation on a list of preferences takes. An edit takes any of the row's fields and leaves the rest as they
// are; null clears a field that can be empty.

export const ADD_LIKE_BODY = valibot.strictObject({ ...LIKE_ROW, why: WHY });
export const EDIT_LIKE_BODY = valibot.strictObject({ ...LIKE_EDIT, why: WHY });
export const ADD_DISLIKE_BODY = valibot.strictObject({ ...DISLIKE_ROW, why: WHY });
export const EDIT_DISLIKE_BODY = valibot.strictObject({ ...DISLIKE_EDIT, why: WHY });

/** Puts a list in a new order: the id of every row of the list, each once. */
export const ORDER_BODY = valibot.strictObject({ ids: valibot.array(ID), why: WHY });

/** One change to the settings: what changed, who was acting and why. */
export const SETTINGS_CHANGE = valibot.object({
    id: ID,
    at: MOMENT,
    /** The user whose settings changed; null for a change the pipeline made, and for an old restore. */
    username: valibot.nullable(valibot.string()),
    via: CHANGE_VIA,
    /** The name of the access token it came in with, when it came in with one. */
    tokenName: valibot.nullable(valibot.string()),
    /** The operation's name, such as `source.turn_off` or `like.edit`. */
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
