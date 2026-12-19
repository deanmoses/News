import {
    CHANGE_SUBJECT,
    CHANGE_VIA,
    type Day,
    ITEM_STATE,
    type Moment,
    PLACE,
    RETRY_SUBJECT,
    RUN_STARTER,
    SOURCE_CADENCE,
    SOURCE_KIND,
    SOURCE_PRIORITY,
    type SourceKind,
    TAUGHT_ACT,
    TOKEN_SCOPE,
} from '@news/shared';
import { sql } from 'drizzle-orm';
import { check, index, integer, primaryKey, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core';

// Every rule about a single row is a constraint here, so that no code path can write a row the rules forbid. A check
// whose expression comes out NULL passes, so every rule below says what it needs to be non-null.
//
// Two timestamps are compared only when SQLite's clock wrote both. One the Worker wrote, such as `expires_at` or
// `finished_at`, is from another clock, and a rule that one follows the other would fail on the clocks' disagreement.
//
// SQLite cannot add a check to a table that exists, so a new one rebuilds its table: drizzle-kit writes a migration
// that copies the rows into a new table, drops the old and renames the new. That is safe only for a table nothing
// points at, and lint refuses it for any other; see .claude/rules/database.md before changing a check on such a table.
//
// A user's preferences are rows, not a document: `user_like` and `user_dislike`, plus the text
// in `about_user` and the priority each `follow` gives a source. Each row is one user's. The scoring prompt is
// assembled from them, and `preferences_version` records each state they have been in. The rows themselves are personal and are never in a migration; api/src/settings/ reads and changes them.

function sqlList(values: readonly string[]): string {
    return values.map((value) => `'${value}'`).join(', ');
}

/** SQLite's clock in the format `created_at` and `updated_at` hold: `2001-06-15T12:34:56.789Z`. */
export const NOW = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

/**
 * `column` is a timestamp in the one format the defaults write. SQLite reads the text as a date and writes it out again
 * in that format, so only a real date spelled exactly that way comes back unchanged; `IS` rather than `=` so that text
 * SQLite cannot read as a date, which comes back as null, fails.
 */
function timestampSql(column: string): string {
    return `strftime('%Y-%m-%dT%H:%M:%fZ', ${column}) IS ${column}`;
}

/** `column` is a calendar day spelled `2001-06-15`, or, when `nullable`, null. */
function daySql(column: string, { nullable = false } = {}): string {
    return `${nullable ? `${column} IS NULL OR ` : ''}date(${column}) IS ${column}`;
}

/** `column` is text with something in it once spaces, tabs and line breaks are trimmed. */
function filledSql(column: string): string {
    return `trim(${column}, char(32, 9, 10, 13)) <> ''`;
}

/** `column` is null or text with something in it. */
function filledOrNullSql(column: string): string {
    return `${column} IS NULL OR ${filledSql(column)}`;
}

/** `column` is null or a timestamp in the format the defaults write. */
function timestampOrNullSql(column: string): string {
    return `${column} IS NULL OR ${timestampSql(column)}`;
}

/**
 * `column` is a whole number of at least `least`. SQLite keeps text it cannot read as a number in an integer column,
 * and text compares greater than every number, so a comparison alone lets it through.
 */
function wholeSql(column: string, least: number): string {
    return `typeof(${column}) = 'integer' AND ${column} >= ${String(least)}`;
}

/**
 * When each row was made and last changed, both from SQLite's clock. Drizzle's update builder sets `updated_at` on its
 * own; an upsert sets it in its conflict clause.
 */
const timestamps = {
    createdAt: text('created_at').$type<Moment>().notNull().default(NOW),
    updatedAt: text('updated_at')
        .$type<Moment>()
        .notNull()
        .default(NOW)
        .$onUpdate(() => NOW),
};

/** The constraints every table's timestamps meet, named after the table since a check's name is per database. */
function timestampChecks(table: string): ReturnType<typeof check>[] {
    return [
        check(`${table}_created_at_format`, sql.raw(timestampSql('created_at'))),
        check(`${table}_updated_at_format`, sql.raw(timestampSql('updated_at'))),
        check(`${table}_updated_after_created`, sql.raw('updated_at >= created_at')),
    ];
}

/** Where a preference row sits among its table's rows when the prompt lists them; earlier ranks higher. */
const position = integer('position').notNull();

/**
 * The kinds of item a like or a dislike is for, as a JSON list; null for every kind. Which words may be in it is
 * held by `KINDS` in shared/src/settings.ts, since a check cannot look inside a list.
 */
const kinds = text('kinds', { mode: 'json' }).$type<SourceKind[]>();

/**
 * The check that a `username` is not blank. The foreign key already refuses a blank one, so a new table needs none: these
 * stay only because taking one off rebuilds its table.
 */
function usernameCheck(table: string): ReturnType<typeof check> {
    return check(`${table}_username_check`, sql.raw(filledSql('username')));
}

function kindsCheck(table: string): ReturnType<typeof check> {
    return check(
        `${table}_kinds_check`,
        sql.raw(`kinds IS NULL OR (json_valid(kinds) AND json_type(kinds) = 'array' AND json_array_length(kinds) > 0)`),
    );
}

function positionCheck(table: string): ReturnType<typeof check> {
    return check(`${table}_position_check`, sql.raw(wholeSql('position', 0)));
}

/**
 * A feed, as it is for everyone. Who follows it, and what each user thinks of it, is in `follow`; the pipeline
 * collects from a feed while anyone does. It keeps its row when its address changes.
 */
export const source = sqliteTable(
    'source',
    {
        id: integer('id').primaryKey({ autoIncrement: true }),
        /**
         * The publication's name, shown beside each item. Its feeds share it, as the sections of a magazine do, and the
         * reading view spaces them out as one. The feed is what identifies the row.
         */
        name: text('name').notNull(),
        /**
         * Which part of the publication the feed is, in the publication's own word for it, such as "Europe" or "Curated".
         * Null for a feed of the whole of it.
         */
        section: text('section'),
        feedUrl: text('feed_url').notNull().unique(),
        kind: text('kind', { enum: SOURCE_KIND.options }).notNull(),
        /**
         * How often it publishes, which sets how long its items keep their full score. The default only
         * filled the rows that existed when the column was added; whatever adds a source says its cadence.
         */
        cadence: text('cadence', { enum: SOURCE_CADENCE.options }).notNull().default('weekly'),
        /**
         * The `ETag` and `Last-Modified` the site gave the copy of the feed last collected. A run sends them back, so a
         * feed that has not changed since is not sent again. Null until a run has stored the feed's items, and when
         * the site gives none.
         */
        feedEtag: text('feed_etag'),
        feedLastModified: text('feed_last_modified'),
        /**
         * The PARSER_VERSION of api/src/pipeline/feed.ts that read that copy. A run whose parser is another version
         * asks for the feed whole, so a change to the parser reaches a feed that has not changed.
         */
        feedParser: integer('feed_parser'),
        /**
         * When the feed last answered, with a new copy or word that it had not changed, as `2001-06-15T12:34:56.789Z`.
         * Null until it has. A run says it of each feed that fails, which tells a bad day from a feed that is gone.
         */
        feedCollectedAt: text('feed_collected_at').$type<Moment>(),
        /**
         * A podcast's id in Apple Podcasts, the number after `id` in its address there. A run asks Apple for its latest
         * episodes, so an episode opens in the Podcasts app. A run finds the id of a followed podcast that
         * has none (api/src/pipeline/apple.ts) and never replaces one that is set. Null for anything else.
         */
        applePodcastsId: integer('apple_podcasts_id'),
        /**
         * What the source is, in a few words, for a user who does not know it.
         * Null until someone says.
         */
        description: text('description'),
        /**
         * When the feed answered as the source was added, to be followed or for others to follow, as
         * `2001-06-15T12:34:56.789Z`. With `feed_collected_at`, it says the address is a feed: one that was only turned
         * down is never asked. No run sets it, and it bears on nothing a run does.
         */
        feedCheckedAt: text('feed_checked_at').$type<Moment>(),
        /**
         * The site its stories are on, as `https://example.com`, from the feed as it was then. It says where the source
         * is, and whose icon it has, until a story of its own does.
         */
        site: text('site'),
        ...timestamps,
    },
    (table) => [
        index('source_name').on(table.name),
        check('source_name_check', sql.raw(filledSql('name'))),
        check('source_section_check', sql.raw(filledOrNullSql('section'))),
        check('source_feed_url_check', sql.raw(`feed_url GLOB 'http://?*' OR feed_url GLOB 'https://?*'`)),
        check('source_kind_check', sql.raw(`kind IN (${sqlList(SOURCE_KIND.options)})`)),
        check('source_cadence_check', sql.raw(`cadence IN (${sqlList(SOURCE_CADENCE.options)})`)),
        check('source_feed_etag_check', sql.raw(filledOrNullSql('feed_etag'))),
        check('source_feed_last_modified_check', sql.raw(filledOrNullSql('feed_last_modified'))),
        check('source_feed_parser_check', sql.raw(`feed_parser IS NULL OR (${wholeSql('feed_parser', 0)})`)),
        check('source_feed_collected_at_format', sql.raw(timestampOrNullSql('feed_collected_at'))),
        // The copy's validators and parser are stored in the same write that says the feed answered.
        check('source_feed_parser_needs_collected', sql.raw('feed_parser IS NULL OR feed_collected_at IS NOT NULL')),
        check(
            'source_apple_podcasts_id_check',
            sql.raw(`apple_podcasts_id IS NULL OR (${wholeSql('apple_podcasts_id', 1)} AND kind = 'listen')`),
        ),
        check('source_description_check', sql.raw(filledOrNullSql('description'))),
        check('source_feed_checked_at_format', sql.raw(timestampOrNullSql('feed_checked_at'))),
        check('source_site_check', sql.raw(`site IS NULL OR site GLOB 'http://?*' OR site GLOB 'https://?*'`)),
        ...timestampChecks('source'),
    ],
);

/**
 * What is to be asked again about a source, and when: its feed, which did not answer, or Apple Podcasts, which did not
 * answer or does not list an episode of it yet. It is how things stand now: the row goes when the answer comes, so what is in trouble is what has a row
 * with an error. api/src/pipeline/retries.ts alone reads and writes it. What went wrong earlier is in the Worker's log.
 */
export const sourceRetry = sqliteTable(
    'source_retry',
    {
        sourceId: integer('source_id')
            .notNull()
            .references(() => source.id),
        subject: text('subject', { enum: RETRY_SUBJECT.options }).notNull(),
        askedAt: text('asked_at').$type<Moment>().notNull(),
        /** It is not asked before this, whoever's run it is. */
        nextAt: text('next_at').$type<Moment>().notNull(),
        /** What went wrong, the last time. Null when Apple answered without an episode it may yet list. */
        error: text('error'),
        /** When it first went wrong, with no answer since. */
        failingSince: text('failing_since').$type<Moment>(),
        ...timestamps,
    },
    (table) => [
        primaryKey({ columns: [table.sourceId, table.subject] }),
        check('source_retry_subject_check', sql.raw(`subject IN (${sqlList(RETRY_SUBJECT.options)})`)),
        check('source_retry_asked_at_format', sql.raw(timestampSql('asked_at'))),
        check('source_retry_next_at_format', sql.raw(timestampSql('next_at'))),
        check('source_retry_error_check', sql.raw(filledOrNullSql('error'))),
        check('source_retry_failing_since_format', sql.raw(timestampOrNullSql('failing_since'))),
        check('source_retry_failing_has_error', sql.raw('(error IS NULL) = (failing_since IS NULL)')),
        // A feed that answers has no row, so one that has is in trouble.
        check('source_retry_feed_has_error', sql.raw(`subject <> 'feed' OR error IS NOT NULL`)),
        ...timestampChecks('source_retry'),
    ],
);

/**
 * Each site's favicon as a data URL, fetched once so the reading view never waits on one. A null `data_url` records
 * that the site was asked and had none, so it is not asked again.
 */
export const siteIcon = sqliteTable(
    'site_icon',
    {
        /** The host of the item links the icon is for, as `URL.host` spells it. */
        host: text('host').primaryKey(),
        dataUrl: text('data_url'),
        ...timestamps,
    },
    () => [
        check('site_icon_host_check', sql.raw(`host <> '' AND host NOT GLOB '*[/ ]*'`)),
        check('site_icon_data_url_check', sql.raw(`data_url IS NULL OR data_url GLOB 'data:image/?*'`)),
        ...timestampChecks('site_icon'),
    ],
);

/** One article, video or podcast episode. `created_at` is when the pipeline first saw it. */
export const item = sqliteTable(
    'item',
    {
        /** The first ten hex digits of the SHA-1 of the `link` it came in with, as the prototype made them. */
        id: text('id').primaryKey(),
        sourceId: integer('source_id')
            .notNull()
            .references(() => source.id),
        /** The headline, as its feed has it now: one that changes it, or the summary, is followed, and the scores stay. */
        title: text('title').notNull(),
        /** Where the item is read, watched or heard. For a podcast with no page of its own, the audio file. A feed that moves may give it another. */
        link: text('link').notNull().unique(),
        /** Empty when the feed gave nothing worth showing. */
        summary: text('summary').notNull().default(''),
        /** The day the source published it. Shown in the reading view, never sorted by. */
        publishedOn: text('published_on').$type<Day>().notNull(),
        imageUrl: text('image_url'),
        /** Whether the article page has been asked for an image and is not to be asked again. Set as it is asked. */
        imageLookedUp: integer('image_looked_up', { mode: 'boolean' }).notNull().default(false),
        /**
         * Why the page gave no answer, the last time it was asked for an image, and how many times it has not. After a
         * fault that may pass it is asked again, a few times. Null once it answers. api/src/pipeline/images.ts alone
         * writes both: `item` cannot be rebuilt to check them.
         */
        imageError: text('image_error'),
        imageFailures: integer('image_failures').notNull().default(0),
        /**
         * Whether the model has been asked, and gave an answer that could be used, if the item repeats another. One that
         * made the cut and has not been is what grouping still has to do, whichever run scored it.
         */
        groupingAsked: integer('grouping_asked', { mode: 'boolean' }).notNull().default(false),
        /**
         * The episode in Apple Podcasts, which the reading view links in place of `link` so that it opens in the
         * Podcasts app. Null until Apple's directory lists it, and for anything not a podcast. Its rule, an
         * `https://podcasts.apple.com/` address, is kept by api/src/pipeline/apple.ts, which alone writes it: `item`
         * cannot be rebuilt to check it.
         */
        appleLink: text('apple_link'),
        /**
         * What else its feed says of it (deanmoses/News#128), kept for a user to be told of their own reading: no screen shows
         * these and the scorer is not told them. Each is null for an item whose feed has not been read since they were kept.
         * api/src/pipeline/clean.ts makes them and api/src/pipeline/store.ts alone writes them: `item` cannot be rebuilt to
         * check them.
         *
         * `authors` is the people it is by, as a JSON list, empty when the feed names none; it stays null for a video or a
         * podcast episode, whose feed names its channel or its show.
         */
        authors: text('authors', { mode: 'json' }).$type<string[]>(),
        /** Its feed's categories and keywords as one JSON list, as the feed spells them; empty when it has none. */
        categories: text('categories', { mode: 'json' }).$type<string[]>(),
        /** How long an episode runs. Null also when its feed does not say. */
        durationSeconds: integer('duration_seconds'),
        ...timestamps,
    },
    (table) => [
        index('item_source_id').on(table.sourceId),
        // The reading view reads only items young enough to make the cut.
        index('item_created_at').on(table.createdAt),
        check('item_id_format', sql.raw(`length(id) = 10 AND id NOT GLOB '*[^0-9a-f]*'`)),
        check('item_title_check', sql.raw(filledSql('title'))),
        check('item_link_check', sql.raw(`link GLOB 'http://?*' OR link GLOB 'https://?*'`)),
        check('item_published_on_format', sql.raw(daySql('published_on'))),
        check(
            'item_image_url_check',
            sql.raw(`image_url IS NULL OR image_url GLOB 'http://?*' OR image_url GLOB 'https://?*'`),
        ),
        check('item_image_looked_up_check', sql.raw('image_looked_up IN (0, 1)')),
        ...timestampChecks('item'),
    ],
);

/**
 * The other feeds that carry an item, as two sections of one magazine carry one article. An item is stored once, under
 * the feed that brought it in first, its `source_id`; a row here is a feed seen to carry it since. A user who follows
 * only the second feed is given the item by it, and an item that has dropped out of a feed leaves no other sign that
 * the feed had it.
 */
export const itemAlsoIn = sqliteTable(
    'item_also_in',
    {
        itemId: text('item_id')
            .notNull()
            .references(() => item.id, { onDelete: 'cascade' }),
        /** Never the item's own `source_id`, which api/src/pipeline/store.ts, the one writer, sees to. */
        sourceId: integer('source_id')
            .notNull()
            .references(() => source.id),
        ...timestamps,
    },
    (table) => [primaryKey({ columns: [table.itemId, table.sourceId] }), ...timestampChecks('item_also_in')],
);

/**
 * What each feed that carries an item calls it: an RSS item's `guid` or an Atom entry's `id`. An item whose link changes is
 * known by it, and so keeps its scores. It means something only within its own feed, so one item may have several.
 */
export const itemGuid = sqliteTable(
    'item_guid',
    {
        sourceId: integer('source_id')
            .notNull()
            .references(() => source.id),
        guid: text('guid').notNull(),
        itemId: text('item_id')
            .notNull()
            .references(() => item.id, { onDelete: 'cascade' }),
        ...timestamps,
    },
    (table) => [
        primaryKey({ columns: [table.sourceId, table.guid] }),
        index('item_guid_item_id').on(table.itemId),
        check('item_guid_guid_check', sql.raw(filledSql('guid'))),
        ...timestampChecks('item_guid'),
    ],
);

/**
 * Each state the preferences have been in that scored something. `snapshot` is what the scorer was told at that
 * version, as JSON, so a score can be traced to the preferences that produced it. No change to a setting writes a row:
 * scoring does, when what it is about to tell the scorer differs from the latest snapshot
 * (api/src/settings/version.ts), so several edits made in one sitting are one version.
 */
export const preferencesVersion = sqliteTable(
    'preferences_version',
    {
        id: integer('id').primaryKey({ autoIncrement: true }),
        username: text('username')
            .notNull()
            .references(() => user.username),
        /** What changed, in a line: the operations recorded in `settings_change` since the version before. */
        note: text('note').notNull(),
        snapshot: text('snapshot').notNull(),
        ...timestamps,
    },
    () => [
        usernameCheck('preferences_version'),
        check('preferences_version_note_check', sql.raw(filledSql('note'))),
        check('preferences_version_snapshot_check', sql.raw(`json_valid(snapshot) AND json_type(snapshot) = 'object'`)),
        ...timestampChecks('preferences_version'),
    ],
);

/**
 * The record of changes to the settings: one row per operation, written with the change itself and never edited. It
 * says what changed and who was acting, for sources as for preferences. The rows are personal.
 */
export const settingsChange = sqliteTable(
    'settings_change',
    {
        id: integer('id').primaryKey({ autoIncrement: true }),
        /**
         * The user whose settings changed. Null for the pipeline's change to a feed, and for a restore from before 16
         * December 2026.
         */
        username: text('username').references(() => user.username),
        via: text('via', { enum: CHANGE_VIA.options }).notNull(),
        /** The name of the access token the change came in with. */
        tokenName: text('token_name'),
        /**
         * The operation's name, such as `source.turn_off`. The list belongs to api/src/settings/, so it is not
         * checked.
         */
        operation: text('operation').notNull(),
        subject: text('subject', { enum: CHANGE_SUBJECT.options }).notNull(),
        /** Which row. Not a foreign key, since the row may be removed later. Null for a whole list or everything. */
        subjectId: integer('subject_id'),
        /**
         * The row's fields as JSON on each side of the change: no `before` for an addition, no `after` for a removal.
         */
        before: text('before'),
        after: text('after'),
        /** Why, in the words of whoever made the change. */
        why: text('why'),
        ...timestamps,
    },
    () => [
        check('settings_change_via_check', sql.raw(`via IN (${sqlList(CHANGE_VIA.options)})`)),
        // Every change is some user's but the pipeline's. A restore is too, but the first ones did not say whose.
        check(
            'settings_change_username_by_via',
            sql.raw(`via = 'restore' OR (username IS NOT NULL) = (via IN ('session', 'token'))`),
        ),
        check('settings_change_token_name_check', sql.raw(filledOrNullSql('token_name'))),
        check('settings_change_token_name_by_via', sql.raw(`(token_name IS NOT NULL) = (via = 'token')`)),
        check('settings_change_operation_check', sql.raw(filledSql('operation'))),
        check('settings_change_subject_check', sql.raw(`subject IN (${sqlList(CHANGE_SUBJECT.options)})`)),
        check('settings_change_before_check', sql.raw('before IS NULL OR json_valid(before)')),
        check('settings_change_after_check', sql.raw('after IS NULL OR json_valid(after)')),
        check('settings_change_why_check', sql.raw(filledOrNullSql('why'))),
        ...timestampChecks('settings_change'),
    ],
);

/** The scorer's judgment of an item, as a live score and a trial's each hold it. */
const judgment = {
    /** 0 to 100; 50 or more makes the cut. */
    score: integer('score').notNull(),
    /** `keep`, or the reason the item is left out. The list belongs to the scoring prompt, so it is not checked. */
    category: text('category').notNull(),
    /** The subject area, which the layout uses to keep a mix. Also the prompt's list. */
    topic: text('topic').notNull(),
    /**
     * One line on what the piece is about, shown under the title. Before December 2026, one left out has why it was
     * instead. Empty when the scorer gave none.
     */
    reason: text('reason').notNull(),
    /**
     * For a duplicate, the id of the item that covers the same news better; otherwise null. Only scores from before
     * December 2026 have one, from when items were scored in batches: grouping finds repeats now. It is not a
     * foreign key, because SQLite adds a column's key without its `ON DELETE`, which would stop an item from being
     * deleted while a duplicate names it.
     */
    duplicateOf: text('duplicate_of'),
    /**
     * The kind of piece it is, from the prompt's list. Null from a prompt that does not ask, as for the two below.
     * The three have no check, since adding one would rebuild the table; api/src/pipeline/score.ts sees to them.
     */
    form: text('form'),
    /** The names of the user's likes and dislikes it matched, as JSON lists, best fit first. A name may be gone since. */
    likes: text('likes', { mode: 'json' }).$type<string[]>(),
    dislikes: text('dislikes', { mode: 'json' }).$type<string[]>(),
    /** The model that scored it, as the API names it. */
    model: text('model').notNull(),
};

/** The constraints a judgment meets in each table that holds one. */
function judgmentChecks(table: string): ReturnType<typeof check>[] {
    return [
        check(`${table}_score_range`, sql.raw(`typeof(score) = 'integer' AND score BETWEEN 0 AND 100`)),
        check(`${table}_category_check`, sql.raw(filledSql('category'))),
        check(`${table}_topic_check`, sql.raw(filledSql('topic'))),
        check(`${table}_model_check`, sql.raw(filledSql('model'))),
    ];
}

/**
 * The scorer's judgment of an item for one user, by that user's preferences; replaced when it is scored again.
 *
 * A row is also what makes an item the user's, to be shown and found by. Their run gives them one for each item of a
 * feed they follow (api/src/pipeline/scoring.ts), and nothing takes it away, so what was collected before they
 * stopped following a feed stays theirs. The exception is a row with `through_people`.
 */
export const score = sqliteTable(
    'score',
    {
        username: text('username')
            .notNull()
            .references(() => user.username),
        itemId: text('item_id')
            .notNull()
            .references(() => item.id, { onDelete: 'cascade' }),
        ...judgment,
        preferencesVersionId: integer('preferences_version_id')
            .notNull()
            .references(() => preferencesVersion.id),
        /**
         * Whether the user has the item only because someone they follow read it, no feed of theirs carrying it. Such an
         * item is theirs for as long as someone they follow has read it, or once they have closed it: scoreOf() in
         * api/src/pipeline/scores.ts.
         */
        throughPeople: integer('through_people', { mode: 'boolean' }).notNull().default(false),
        ...timestamps,
    },
    (table) => [
        primaryKey({ columns: [table.username, table.itemId] }),
        // The key finds a user's scores; this finds an item's, whoever's they are.
        index('score_item_id').on(table.itemId),
        usernameCheck('score'),
        ...judgmentChecks('score'),
        check('score_through_people_check', sql.raw('through_people IN (0, 1)')),
        ...timestampChecks('score'),
    ],
);

/**
 * A change to the preferences being tried before it is made (deanmoses/News#96): what is proposed, and how the items
 * the reading view could show score under it. A user has at most one, and it changes no setting and no live score
 * until it is accepted, which removes it, as rejecting it does. The row is personal.
 */
export const trial = sqliteTable(
    'trial',
    {
        /** Never used twice, so an address that names a trial since replaced names nothing. */
        id: integer('id').primaryKey({ autoIncrement: true }),
        username: text('username')
            .notNull()
            .unique()
            .references(() => user.username),
        /** Why it is being tried, in the words of whoever started it. */
        note: text('note'),
        /** The lists of preferences as they would be, as JSON: only the lists the trial changes. */
        proposal: text('proposal').notNull(),
        /**
         * What the preferences were when it started, as JSON. Accepting is refused once they differ, since the proposal
         * would undo whatever changed them and the trial's scores would not be those of the result.
         */
        base: text('base').notNull(),
        /**
         * When scoring ended, well or badly, as `2001-06-15T12:34:56.789Z`. Null while it scores, and if it never said.
         */
        finishedAt: text('finished_at').$type<Moment>(),
        /** What scoring did, as the ScoringOutcome of api/src/pipeline/scoring.ts. */
        outcome: text('outcome'),
        /** Why scoring stopped, when it did. */
        error: text('error'),
        ...timestamps,
    },
    () => [
        check('trial_note_check', sql.raw(filledOrNullSql('note'))),
        check('trial_proposal_check', sql.raw(`json_valid(proposal) AND json_type(proposal) = 'object'`)),
        check('trial_base_check', sql.raw(`json_valid(base) AND json_type(base) = 'object'`)),
        check('trial_finished_at_format', sql.raw(timestampOrNullSql('finished_at'))),
        // A trial says what its scoring did and why it stopped only as that ends.
        check('trial_ending_needs_finished', sql.raw('finished_at IS NOT NULL OR (outcome IS NULL AND error IS NULL)')),
        check(
            'trial_outcome_check',
            sql.raw(`outcome IS NULL OR (json_valid(outcome) AND json_type(outcome) = 'object')`),
        ),
        check('trial_error_check', sql.raw(filledOrNullSql('error'))),
        ...timestampChecks('trial'),
    ],
);

/**
 * A trial's judgment of an item. An item the trial has no row for keeps
 * its live score wherever the trial is read. Accepting the trial copies these over the live scores.
 */
export const trialScore = sqliteTable(
    'trial_score',
    {
        trialId: integer('trial_id')
            .notNull()
            .references(() => trial.id, { onDelete: 'cascade' }),
        itemId: text('item_id')
            .notNull()
            .references(() => item.id, { onDelete: 'cascade' }),
        ...judgment,
        ...timestamps,
    },
    (table) => [
        primaryKey({ columns: [table.trialId, table.itemId] }),
        ...judgmentChecks('trial_score'),
        ...timestampChecks('trial_score'),
    ],
);

/** The columns of `table` that are a judgment, by name, so that one can be copied whole from one table to the other. */
export function judgmentOf(table: typeof score | typeof trialScore) {
    const { category, topic, reason, duplicateOf, form, likes, dislikes, model } = table;
    return { score: table.score, category, topic, reason, duplicateOf, form, likes, dislikes, model };
}

/**
 * What several items repeat: one event, announcement or discovery, or one piece a publisher carries twice. The
 * table and its columns keep the older word, story, since renaming them would mean copying them in production.
 */
export const cluster = sqliteTable(
    'story',
    {
        id: integer('id').primaryKey({ autoIncrement: true }),
        /** A short plain name for the cluster, from the grouping model. */
        label: text('label').notNull(),
        ...timestamps,
    },
    () => [check('story_label_check', sql.raw(filledSql('label'))), ...timestampChecks('story')],
);

/** Which cluster an item belongs to. An item is in at most one. */
export const clusterItem = sqliteTable(
    'story_item',
    {
        itemId: text('item_id')
            .primaryKey()
            .references(() => item.id, { onDelete: 'cascade' }),
        clusterId: integer('story_id')
            .notNull()
            .references(() => cluster.id, { onDelete: 'cascade' }),
        ...timestamps,
    },
    (table) => [index('story_item_story_id').on(table.clusterId), ...timestampChecks('story_item')],
);

/**
 * What a user did with an item, kept here so that each of their devices agrees. No row means they have done nothing
 * with it. What one user closes stays open for every other, so whatever reads or writes these names the user.
 */
export const itemState = sqliteTable(
    'item_state',
    {
        username: text('username')
            .notNull()
            .references(() => user.username),
        itemId: text('item_id')
            .notNull()
            .references(() => item.id, { onDelete: 'cascade' }),
        state: text('state', { enum: ITEM_STATE.options }).notNull(),
        /** Where they were when they closed it. Null when that is not known, as for one closed before December 2026. */
        place: text('place', { enum: PLACE.options }),
        ...timestamps,
    },
    (table) => [
        primaryKey({ columns: [table.username, table.itemId] }),
        check('item_state_state_check', sql.raw(`state IN (${sqlList(ITEM_STATE.options)})`)),
        check('item_state_place_check', sql.raw(`place IS NULL OR place IN (${sqlList(PLACE.options)})`)),
        ...timestampChecks('item_state'),
    ],
);

/**
 * That a user opened an item, and where they were: one row for a user and an item, however often they open it.
 * `created_at` and `place` are of the first time, which is where they found it, and `updated_at` is when they last did. It is kept so that the user can
 * be told of their own reading when they ask, such as what they open and never close. Nothing is scored, ordered or left
 * out by it, and no screen shows it or counts it.
 *
 * It is one user's alone, as what they marked `skipped` is: whatever reads or writes these names the user, and nothing
 * anyone else is answered may hint at it. An open is not a read, and some are missed: the app records a click or a tap,
 * not a link opened from the browser's own menu.
 */
export const itemOpen = sqliteTable(
    'item_open',
    {
        username: text('username')
            .notNull()
            .references(() => user.username),
        itemId: text('item_id')
            .notNull()
            .references(() => item.id, { onDelete: 'cascade' }),
        place: text('place', { enum: PLACE.options }).notNull(),
        ...timestamps,
    },
    (table) => [
        primaryKey({ columns: [table.username, table.itemId] }),
        check('item_open_place_check', sql.raw(`place IN (${sqlList(PLACE.options)})`)),
        ...timestampChecks('item_open'),
    ],
);

/**
 * How many times a user has done each thing they are told the meaning of until they have done it a few times: closing an
 * item either way, and restoring one. It is counted no further than that, which the code that writes it holds
 * (`TAUGHT_AFTER`), and no row means never. It is one user's alone, so whatever reads or writes these names the user.
 *
 * Which acts there are is held by the column's type and by what the API takes, and by no check: SQLite cannot change a
 * check, so each new thing to tell a user of would rebuild the table. So a new one needs no migration.
 */
export const timesDone = sqliteTable(
    'times_done',
    {
        username: text('username')
            .notNull()
            .references(() => user.username),
        act: text('act', { enum: TAUGHT_ACT.options }).notNull(),
        times: integer('times').notNull(),
        ...timestamps,
    },
    (table) => [
        primaryKey({ columns: [table.username, table.act] }),
        check('times_done_times_check', sql.raw('times >= 1')),
        ...timestampChecks('times_done'),
    ],
);

/**
 * A user's side of a feed: whether they follow it, and what they think of it. A user with no row for a feed has
 * never followed it or turned it down.
 */
export const follow = sqliteTable(
    'follow',
    {
        username: text('username')
            .notNull()
            .references(() => user.username),
        /** No delete rule, since nothing deletes a feed, and with one `source` could not be rebuilt. */
        sourceId: integer('source_id')
            .notNull()
            .references(() => source.id),
        /** Whether the user follows the feed. One nobody follows is no longer fetched; its items stay. */
        active: integer('active', { mode: 'boolean' }).notNull(),
        /**
         * Why the user does not follow it, in their words: what was wrong with it when it was tried or considered, so
         * that it is not suggested again. Null for a feed they follow, and for one turned off before reasons were kept
         * or, before 16 December 2026, by a restore whose file did not list it.
         */
        inactiveReason: text('inactive_reason'),
        /** How much the user favors the source. */
        priority: text('priority', { enum: SOURCE_PRIORITY.options }).notNull().default('normal'),
        ...timestamps,
    },
    (table) => [
        primaryKey({ columns: [table.username, table.sourceId] }),
        // The key finds a user's feeds; this finds a feed's users.
        index('follow_source_id').on(table.sourceId),
        check('follow_active_check', sql.raw('active IN (0, 1)')),
        check('follow_inactive_reason_check', sql.raw(filledOrNullSql('inactive_reason'))),
        check('follow_inactive_reason_needs_inactive', sql.raw('inactive_reason IS NULL OR active = 0')),
        check('follow_priority_check', sql.raw(`priority IN (${sqlList(SOURCE_PRIORITY.options)})`)),
        ...timestampChecks('follow'),
    ],
);

/**
 * Who follows whom among the users, one way: a user follows another to be told what they read. Only the two in a row may
 * learn of it (api/src/reading-view/people.ts). `follow` is for sources.
 */
export const userFollow = sqliteTable(
    'user_follow',
    {
        /** The user who follows. */
        username: text('username')
            .notNull()
            .references(() => user.username),
        /** The user they follow. */
        followed: text('followed')
            .notNull()
            .references(() => user.username),
        ...timestamps,
    },
    (table) => [
        primaryKey({ columns: [table.username, table.followed] }),
        // The key finds whom a user follows; this finds who follows them.
        index('user_follow_followed').on(table.followed),
        check('user_follow_not_self', sql.raw('username <> followed')),
        ...timestampChecks('user_follow'),
    ],
);

/**
 * What the scorer is told of a user before their lists: who they are, how they read and how they mean to be served, in
 * plain English. A user who has said nothing has no row.
 */
export const aboutUser = sqliteTable(
    'about_user',
    {
        username: text('username')
            .primaryKey()
            .references(() => user.username),
        body: text('body').notNull(),
        ...timestamps,
    },
    () => [check('about_user_body_check', sql.raw(filledSql('body'))), ...timestampChecks('about_user')],
);

/** Something the user wants to read about: `like` is a word of SQL's. Likes come and go, some within weeks. */
export const userLike = sqliteTable(
    'user_like',
    {
        id: integer('id').primaryKey({ autoIncrement: true }),
        username: text('username')
            .notNull()
            .references(() => user.username),
        name: text('name').notNull(),
        /** The like in the user's own words, nuance included; the prompt carries it verbatim. */
        description: text('description').notNull(),
        position,
        /** The last day the like counts; null for one with no end. */
        endsOn: text('ends_on').$type<Day>(),
        /** Anything else worth keeping about the like that is not for the scorer. */
        note: text('note'),
        kinds,
        ...timestamps,
    },
    (table) => [
        unique('user_like_username_name').on(table.username, table.name),
        usernameCheck('user_like'),
        check('user_like_name_check', sql.raw(filledSql('name'))),
        check('user_like_description_check', sql.raw(filledSql('description'))),
        check('user_like_ends_on_format', sql.raw(daySql('ends_on', { nullable: true }))),
        check('user_like_note_check', sql.raw(filledOrNullSql('note'))),
        kindsCheck('user_like'),
        positionCheck('user_like'),
        ...timestampChecks('user_like'),
    ],
);

/** A kind of piece the user does not want shown. */
export const userDislike = sqliteTable(
    'user_dislike',
    {
        id: integer('id').primaryKey({ autoIncrement: true }),
        username: text('username')
            .notNull()
            .references(() => user.username),
        name: text('name').notNull(),
        description: text('description').notNull(),
        kinds,
        position,
        ...timestamps,
    },
    (table) => [
        unique('user_dislike_username_name').on(table.username, table.name),
        usernameCheck('user_dislike'),
        check('user_dislike_name_check', sql.raw(filledSql('name'))),
        check('user_dislike_description_check', sql.raw(filledSql('description'))),
        kindsCheck('user_dislike'),
        positionCheck('user_dislike'),
        ...timestampChecks('user_dislike'),
    ],
);

/**
 * Who may log in. The name is what the session cookie carries. No row is in a migration: api/scripts/invite.ts adds
 * one with the first invite it mints for the name. One who is removed keeps their row, since the record of changes to
 * the settings names them, and so that nobody else is given the name: a session or a connected app that still carries
 * it would be theirs.
 */
export const user = sqliteTable(
    'user',
    {
        username: text('username').primaryKey(),
        /** When api/scripts/remove-user.ts took their login away, for good. Null for everyone who may log in. */
        removedAt: text('removed_at'),
        ...timestamps,
    },
    () => [
        check('user_username_format', sql.raw(`username GLOB '[a-z]*' AND username NOT GLOB '*[^a-z0-9_]*'`)),
        check('user_removed_at_format', sql.raw(timestampOrNullSql('removed_at'))),
        check('user_removed_after_created', sql.raw('removed_at IS NULL OR removed_at >= created_at')),
        ...timestampChecks('user'),
    ],
);

/** Passkeys. A user has one per password manager or device they registered. */
export const passkey = sqliteTable(
    'passkey',
    {
        credentialId: text('credential_id').primaryKey(),
        username: text('username')
            .notNull()
            .references(() => user.username),
        /** Checks the signature a login sends. */
        publicKey: text('public_key').notNull(),
        /** The authenticator's sign count, which only rises, so a lower one gives away a cloned key. */
        counter: integer('counter').notNull().default(0),
        /**
         * Where the browser can reach the passkey (internal, usb, nfc, hybrid…), passed back so it looks there first.
         */
        transports: text('transports', { mode: 'json' }).$type<string[]>(),
        lastUsedAt: text('last_used_at'),
        ...timestamps,
    },
    () => [
        check('passkey_credential_id_check', sql.raw(`credential_id <> ''`)),
        check('passkey_public_key_check', sql.raw(`public_key <> ''`)),
        check('passkey_counter_check', sql.raw(wholeSql('counter', 0))),
        check(
            'passkey_transports_check',
            sql.raw(`transports IS NULL OR (json_valid(transports) AND json_type(transports) = 'array')`),
        ),
        check('passkey_last_used_at_format', sql.raw(timestampOrNullSql('last_used_at'))),
        check('passkey_used_after_created', sql.raw('last_used_at IS NULL OR last_used_at >= created_at')),
        ...timestampChecks('passkey'),
    ],
);

/**
 * One-time links that let whoever opens them register a passkey as `username`. Only the hash of each token is stored;
 * the token itself is in the link.
 */
export const invite = sqliteTable(
    'invite',
    {
        tokenHash: text('token_hash').primaryKey(),
        username: text('username')
            .notNull()
            .references(() => user.username),
        expiresAt: text('expires_at').notNull(),
        usedAt: text('used_at'),
        ...timestamps,
    },
    () => [
        // SHA-256 as lowercase hex.
        check('invite_token_hash_format', sql.raw(`length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'`)),
        check('invite_expires_at_format', sql.raw(timestampSql('expires_at'))),
        check('invite_used_at_format', sql.raw(timestampOrNullSql('used_at'))),
        check('invite_used_after_created', sql.raw('used_at IS NULL OR used_at >= created_at')),
        ...timestampChecks('invite'),
    ],
);

/**
 * Login challenges that have already let someone in, kept until their cookies expire so the same answer cannot be sent
 * again. Synced passkeys report a sign count of 0 on every use, so the count cannot catch a replay.
 */
export const spentChallenge = sqliteTable(
    'spent_challenge',
    {
        challenge: text('challenge').primaryKey(),
        expiresAt: text('expires_at').notNull(),
        ...timestamps,
    },
    (table) => [
        // Each login clears the expired ones, reading only what it deletes.
        index('spent_challenge_expires_at').on(table.expiresAt),
        check('spent_challenge_challenge_check', sql.raw(filledSql('challenge'))),
        check('spent_challenge_expires_at_format', sql.raw(timestampSql('expires_at'))),
        ...timestampChecks('spent_challenge'),
    ],
);

/**
 * Tokens that let something other than a browser act as `username`: a script, a coding session, another service. The
 * caller sends one as `Authorization: Bearer`. Only the hash of each is stored; api/scripts/token.ts prints the token
 * once as it makes it. Revoking one deletes its row.
 */
export const accessToken = sqliteTable(
    'access_token',
    {
        tokenHash: text('token_hash').primaryKey(),
        username: text('username')
            .notNull()
            .references(() => user.username),
        /** What the token is for, in a few words, by which its user tells it from their others and revokes it. */
        name: text('name').notNull(),
        scope: text('scope', { enum: TOKEN_SCOPE.options }).notNull(),
        /** When it stops working; null for one that works until it is revoked. */
        expiresAt: text('expires_at'),
        /** When it last let a request in, to the hour: it is written at most once an hour. */
        lastUsedAt: text('last_used_at'),
        ...timestamps,
    },
    (table) => [
        unique('access_token_username_name').on(table.username, table.name),
        // SHA-256 as lowercase hex.
        check(
            'access_token_token_hash_format',
            sql.raw(`length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'`),
        ),
        check('access_token_name_check', sql.raw(filledSql('name'))),
        check('access_token_scope_check', sql.raw(`scope IN (${sqlList(TOKEN_SCOPE.options)})`)),
        check('access_token_expires_at_format', sql.raw(timestampOrNullSql('expires_at'))),
        check('access_token_last_used_at_format', sql.raw(timestampOrNullSql('last_used_at'))),
        check('access_token_used_after_created', sql.raw('last_used_at IS NULL OR last_used_at >= created_at')),
        ...timestampChecks('access_token'),
    ],
);

export type NewSource = typeof source.$inferInsert;
export type NewItem = typeof item.$inferInsert;
export type NewFollow = typeof follow.$inferInsert;
export type NewItemState = typeof itemState.$inferInsert;
export type NewLike = typeof userLike.$inferInsert;

/**
 * Each run of the pipeline, a user's own or the daily one that starts them, so that what one did outlives its log line and
 * a run that failed or never started can be seen. `created_at` is when it started. Whoever starts a run writes its row first; the run fills in the rest when it
 * ends. A row that stays unfinished is a run that died without a word, and the next run records what Cloudflare says
 * became of it. Rows are kept 90 days.
 */
export const run = sqliteTable(
    'run',
    {
        id: integer('id').primaryKey({ autoIncrement: true }),
        /** The id of its Workflow instance, by which Cloudflare can be asked what became of it. */
        instanceId: text('instance_id').notNull().unique(),
        /**
         * Whose run it is. Null for the daily one, which fetches for everyone and starts a run for each user.
         */
        username: text('username').references(() => user.username),
        startedBy: text('started_by', { enum: RUN_STARTER.options }).notNull(),
        /**
         * The cron expression that fired, for a scheduled run. The schedule is written only in api/wrangler.jsonc, and
         * this is how the Worker knows when the next run is due.
         */
        cron: text('cron'),
        /** When it ended, well or badly, as `2001-06-15T12:34:56.789Z`. Null while it runs, and if it never said. */
        finishedAt: text('finished_at').$type<Moment>(),
        /** Whether it is this run's turn to group, which one run has at a time until it gives it up or ends. */
        isGrouping: integer('is_grouping', { mode: 'boolean' }).notNull().default(false),
        /**
         * What its stages did, as the RunSummary of api/src/pipeline/run.ts, or the DailySummary: only the stages that
         * finished.
         */
        summary: text('summary'),
        /** Why the run as a whole stopped. Null for a run that got through every stage, whatever failed within them. */
        error: text('error'),
        ...timestamps,
    },
    (table) => [
        // Writing an unfinished row is how a run claims its user's place, so two starts at once cannot both have it.
        uniqueIndex('run_one_going')
            .on(table.username)
            .where(sql`finished_at IS NULL`),
        uniqueIndex('run_one_grouping')
            .on(table.isGrouping)
            .where(sql`is_grouping = 1 AND finished_at IS NULL`),
        check('run_instance_id_check', sql.raw(filledSql('instance_id'))),
        check('run_started_by_check', sql.raw(`started_by IN (${sqlList(RUN_STARTER.options)})`)),
        check('run_cron_check', sql.raw(filledOrNullSql('cron'))),
        // Only the schedule has a cron expression, and every scheduled run has the one that fired it.
        check('run_cron_is_the_schedules', sql.raw(`(cron IS NOT NULL) = (started_by = 'schedule')`)),
        check('run_finished_at_format', sql.raw(timestampOrNullSql('finished_at'))),
        // A run says what it did and why it stopped only as it ends.
        check('run_ending_needs_finished', sql.raw('finished_at IS NOT NULL OR (summary IS NULL AND error IS NULL)')),
        check(
            'run_summary_check',
            sql.raw(`summary IS NULL OR (json_valid(summary) AND json_type(summary) = 'object')`),
        ),
        check('run_error_check', sql.raw(filledOrNullSql('error'))),
        ...timestampChecks('run'),
    ],
);
