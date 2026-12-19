import {
    DAY,
    type Day,
    ITEM_STATE,
    type ItemState,
    MOMENT,
    PLACE,
    type Place,
    SOURCE_KIND,
    type SourceKind,
    dayOf,
} from '@news/shared';
import { type SQL, sql } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, schema } from '../db';
import { CUT } from '../pipeline/cut';
import { scoreOf } from '../pipeline/scores';
import { titleSql } from '../settings/feeds';
import { Refused } from '../settings/changes';
import type { Cursor } from './closed';
import { isListedVersion } from './clusters';
import { canOpen, closedBy, opensAt } from './link';

// What a user's own record says of their reading, for them to look into when they ask: how many stories each source,
// like, dislike, subject, form, author or category brought and what became of them, and the stories they closed or
// opened. It is one user's alone, and nothing here is shown on a screen or bears on a score.
//
// It asks what became of a story over time, not where it stands now, which is standing.ts's to say. So a story made
// the cut here if its score is at the cut or above, though it has aged out since, and was left out below it, though it
// was shown because someone the user follows read it. What it shares with the lists is that a cluster closes as one
// (isListedVersion() in clusters.ts).
//
// The score is the one a story has now. Most are scored again in time, so where a story stood on the day it was closed
// is not known from it. Where the user was when they closed it is, for a close since that was kept (`item_state.place`).
//
// An open is not a read, and some are missed (`.claude/rules/reading-view.md`). What a user opened is theirs alone, as
// what they marked `skipped` is: everything here names the user, and nothing here is answered to anyone else.

/** What a tally can be by. */
export const TALLY_BY = valibot.picklist(['source', 'like', 'dislike', 'subject', 'form', 'author', 'category']);
type TallyBy = valibot.InferOutput<typeof TALLY_BY>;

/** How many names a tally answers, those with the most stories. */
const TALLIED_MAX = 100;
/** How many stories one request answers. */
const LISTED_MAX = 50;

/**
 * Every story that is `username`'s and can be shown, as the table `mine`, with what was done with it as `closing`. A
 * cluster closes as one, so its close is counted once, on the version it is listed by, whatever its kind. Its other versions are `with another`, closed or not, so that a story
 * that repeats one already closed is not taken for one left open.
 */
function mine(username: string): SQL {
    const { item, itemState, score, source, clusterItem } = schema;
    return sql`mine AS (
        SELECT
            ${item.id} AS id,
            ${source.id} AS source_id,
            ${titleSql()} AS source,
            ${source.kind} AS kind,
            ${opensAt} AS link,
            ${item.title} AS title,
            ${item.publishedOn} AS published_on,
            ${item.createdAt} AS seen_at,
            ${score.score} AS score,
            ${score.category} AS category,
            ${score.topic} AS subject,
            ${score.form} AS form,
            ${score.reason} AS why,
            ${score.likes} AS likes,
            ${score.dislikes} AS dislikes,
            ${score.throughPeople} AS through_people,
            ${item.authors} AS authors,
            ${item.categories} AS categories,
            ${item.durationSeconds} AS duration_seconds,
            ${itemState.updatedAt} AS closed_at,
            ${itemState.place} AS closed_from,
            coalesce(opened.opens, 0) AS opens,
            opened.opened_at AS opened_at,
            opened.opened_from AS opened_from,
            (opened.opens IS NOT NULL OR EXISTS (
                SELECT 1 FROM item_open other
                JOIN story_item other_version ON other_version.item_id = other.item_id
                WHERE other_version.story_id = ${clusterItem.clusterId}
                AND other.username = ${username}
            )) AS cluster_opened,
            CASE
                WHEN ${itemState.state} IS NOT NULL AND ${isListedVersion(username)} THEN ${itemState.state}
                WHEN ${itemState.state} IS NOT NULL OR EXISTS (
                    SELECT 1 FROM item_state other
                    JOIN story_item other_version ON other_version.item_id = other.item_id
                    WHERE other_version.story_id = ${clusterItem.clusterId}
                    AND other.username = ${username}
                ) THEN 'with another'
            END AS closing
        FROM ${item}
        JOIN ${score} ON ${scoreOf(username)}
        JOIN ${source} ON ${source.id} = ${item.sourceId}
        LEFT JOIN ${itemState} ON ${closedBy(username)}
        LEFT JOIN ${clusterItem} ON ${clusterItem.itemId} = ${item.id}
        -- A story has one row for a user: when and from where they first opened it, and when they last did.
        LEFT JOIN (
            SELECT item_id, 1 AS opens, updated_at AS opened_at, place AS opened_from
            FROM item_open WHERE username = ${username}
        ) opened ON opened.item_id = ${item.id}
        WHERE ${canOpen}
    )`;
}

/** Whether a date of `mine`, a timestamp, is within the days asked for, either of which may be left open. */
function within(column: SQL, since: Day | undefined, until: Day | undefined): SQL {
    const day = sql`substr(${column}, 1, 10)`;
    return sql`(${since === undefined ? sql`1` : sql`${day} >= ${since}`}
        AND ${until === undefined ? sql`1` : sql`${day} <= ${until}`})`;
}

const COUNT = valibot.pipe(valibot.number(), valibot.integer());
const COUNTS = {
    collected: COUNT,
    madeCut: COUNT,
    leftOut: COUNT,
    read: COUNT,
    skipped: COUNT,
    readBelowCut: COUNT,
    readFromLeftOut: COUNT,
    neverClosed: COUNT,
    opened: COUNT,
    openedNeverClosed: COUNT,
};
const TALLIED = valibot.array(
    valibot.object({
        /** `named` for a row of one name, `none` for the stories that matched no name, `unknown` where it was not kept. */
        is: valibot.picklist(['named', 'none', 'unknown']),
        name: valibot.nullable(valibot.string()),
        kind: valibot.nullable(SOURCE_KIND),
        following: valibot.nullable(COUNT),
        ...COUNTS,
    }),
);

/** How many stories there are, and what became of them. */
type Counts = valibot.InferOutput<valibot.ObjectSchema<typeof COUNTS, undefined>>;

/** What a tally answers. */
export interface Tally {
    /** One for each name, the one with the most stories first. A source also says its kind and whether it is followed. */
    rows: (Counts & { name: string; kind?: string; following?: boolean })[];
    /** How many more names there are than `rows` holds, when there are more. */
    moreRows?: number;
    /** The stories that matched no like, or no dislike, or whose feed named no author, or no category. */
    matchedNone?: Counts;
    /** The stories from before what the tally is by was kept, and those it is not kept for, so that nothing is known of them. */
    notKnown?: Counts;
}

/** What to count. */
export interface TallyAsked {
    by: TallyBy;
    /** The source to count within, by id. */
    sourceId?: number | undefined;
    /** The days the stories were collected on, either of which may be left open. */
    since?: Day | undefined;
    until?: Day | undefined;
}

/**
 * How many of `username`'s stories each source, like, dislike, subject, form, author or category has, and what became of
 * them. A story that matched several likes, or has several authors or categories, is counted under each, and names
 * that differ only by case are one. A feed's categories are its own words, so they mean something only within a source. One the user has only because someone they follow read it is
 * counted under no source, since no source of theirs brought it.
 */
export async function tally(
    database: Orm,
    username: string,
    { by, sourceId, since, until }: TallyAsked,
): Promise<Tally> {
    if (by === 'category' && sourceId === undefined) {
        throw new Refused(400, 'Give a source to count categories within: one feed’s categories are not another’s');
    }
    const lists: Partial<Record<TallyBy, SQL>> = {
        like: sql`mine.likes`,
        dislike: sql`mine.dislikes`,
        author: sql`mine.authors`,
        category: sql`mine.categories`,
    };
    const one: Partial<Record<TallyBy, SQL>> = {
        source: sql`mine.source`,
        subject: sql`mine.subject`,
        form: sql`mine.form`,
    };
    const matched = lists[by];
    // A name of a list is in whichever spelling sorts first, since one feed gives a category in several.
    const name = one[by] ?? sql`min(matched.value)`;
    const is =
        matched === undefined
            ? sql`CASE WHEN ${name} IS NULL THEN 'unknown' ELSE 'named' END`
            : sql`CASE WHEN ${matched} IS NULL THEN 'unknown' WHEN matched.value IS NULL THEN 'none' ELSE 'named' END`;
    const grouped = matched === undefined ? sql`1, 2` : sql`1, lower(matched.value)`;
    const following = sql`(
        SELECT follow.active FROM follow WHERE follow.username = ${username} AND follow.source_id = mine.source_id
    )`;
    const found = await database.all(sql`
        WITH ${mine(username)}
        SELECT
            ${is} AS "is",
            ${name} AS name,
            ${by === 'source' ? sql`mine.kind` : sql`NULL`} AS kind,
            ${by === 'source' ? sql`coalesce(${following}, 0)` : sql`NULL`} AS following,
            count(*) AS collected,
            count(CASE WHEN mine.score >= ${CUT} THEN 1 END) AS madeCut,
            count(CASE WHEN mine.score < ${CUT} THEN 1 END) AS leftOut,
            count(CASE WHEN mine.closing = 'read' THEN 1 END) AS read,
            count(CASE WHEN mine.closing = 'skipped' THEN 1 END) AS skipped,
            count(CASE WHEN mine.closing = 'read' AND mine.score < ${CUT} THEN 1 END) AS readBelowCut,
            count(CASE WHEN mine.closing = 'read' AND mine.closed_from = 'left out' THEN 1 END) AS readFromLeftOut,
            count(CASE WHEN mine.closing IS NULL AND mine.score >= ${CUT} THEN 1 END) AS neverClosed,
            count(CASE WHEN mine.opens > 0 THEN 1 END) AS opened,
            count(CASE WHEN mine.opens > 0 AND mine.closing IS NULL THEN 1 END) AS openedNeverClosed
        FROM mine
        ${matched === undefined ? sql`` : sql`LEFT JOIN json_each(coalesce(${matched}, '[]')) matched`}
        WHERE ${within(sql`mine.seen_at`, since, until)}
        AND ${sourceId === undefined ? sql`1` : sql`mine.source_id = ${sourceId}`}
        AND ${by === 'source' ? sql`mine.through_people = 0` : sql`1`}
        GROUP BY ${by === 'source' ? sql`mine.source_id` : grouped}
        ORDER BY collected DESC, name
    `);
    const rows = valibot.parse(TALLIED, found);
    const apart = (which: 'none' | 'unknown'): Counts | undefined => {
        const row = rows.find((each) => each.is === which);
        return row === undefined ? undefined : valibot.parse(valibot.object(COUNTS), row);
    };
    const none = apart('none');
    const unknown = apart('unknown');
    const named = rows.flatMap(({ is: its, name: called, kind, following: follows, ...counts }) =>
        its !== 'named' || called === null
            ? []
            : [
                  {
                      name: called,
                      ...(kind !== null && { kind }),
                      ...(follows !== null && { following: follows === 1 }),
                      ...counts,
                  },
              ],
    );
    return {
        rows: named.slice(0, TALLIED_MAX),
        ...(named.length > TALLIED_MAX && { moreRows: named.length - TALLIED_MAX }),
        ...(none !== undefined && { matchedNone: none }),
        ...(unknown !== undefined && { notKnown: unknown }),
    };
}

const NAMES = valibot.nullable(valibot.pipe(valibot.string(), valibot.parseJson(), valibot.array(valibot.string())));
const LISTED = valibot.array(
    valibot.object({
        id: valibot.string(),
        source: valibot.string(),
        kind: SOURCE_KIND,
        link: valibot.string(),
        title: valibot.string(),
        published_on: DAY,
        score: COUNT,
        category: valibot.string(),
        subject: valibot.string(),
        form: valibot.nullable(valibot.string()),
        why: valibot.string(),
        likes: NAMES,
        dislikes: NAMES,
        authors: NAMES,
        categories: NAMES,
        duration_seconds: valibot.nullable(COUNT),
        closing: valibot.nullable(valibot.picklist([...ITEM_STATE.options, 'with another'])),
        closed_at: valibot.nullable(MOMENT),
        closed_from: valibot.nullable(PLACE),
        opens: COUNT,
        opened_at: valibot.nullable(MOMENT),
        opened_from: valibot.nullable(PLACE),
        cluster_opened: COUNT,
    }),
);
type Listed = valibot.InferOutput<typeof LISTED>[number];

/** What every list here says of a story: what it is, and what the scorer made of it. */
interface Story {
    title: string;
    source: string;
    /** Whether it is read, watched or listened to. */
    kind: SourceKind;
    link: string;
    publishedOn: Day;
    /** What it scores now, which may not be what it scored when it was opened or closed. */
    score: number;
    /** Why it is left out, for one that scores below the cut. */
    leftOutAs?: string;
    subject: string;
    form?: string;
    why: string;
    /** The names of the user's likes and dislikes it matched; neither when it was scored before they were kept. */
    likes?: string[];
    dislikes?: string[];
    /** Who it is by and what its feed files it under, where the feed says; neither for one from before they were kept. */
    authors?: string[];
    categories?: string[];
    /** How long an episode runs, where its feed says. */
    minutes?: number;
}

function storyOf(row: Listed): Story {
    return {
        title: row.title,
        source: row.source,
        kind: row.kind,
        link: row.link,
        publishedOn: row.published_on,
        score: row.score,
        ...(row.score < CUT && { leftOutAs: row.category }),
        subject: row.subject,
        ...(row.form !== null && { form: row.form }),
        why: row.why,
        ...(row.likes !== null && { likes: row.likes }),
        ...(row.dislikes !== null && { dislikes: row.dislikes }),
        ...(row.authors !== null && { authors: row.authors }),
        ...(row.categories !== null && { categories: row.categories }),
        ...(row.duration_seconds !== null && { minutes: Math.round(row.duration_seconds / 60) }),
    };
}

/** A story the user closed. */
export interface ClosedStory extends Story {
    closedAs: ItemState;
    closedOn: Day;
    /** Where they were when they closed it; not there for a close from before that was kept. */
    closedFrom?: Place;
    /** Whether they are known to have opened it, or a story it repeats. */
    opened: boolean;
}

/** Which closed stories to list. Each one given narrows the list. */
export interface ClosedAsked {
    closedAs?: ItemState | undefined;
    sourceId?: number | undefined;
    /** The days they were closed on, either of which may be left open. */
    since?: Day | undefined;
    until?: Day | undefined;
    /** The name of a like, or of a dislike, that they matched, whatever its case. */
    like?: string | undefined;
    dislike?: string | undefined;
    /** Only those by this author, whatever the name's case. */
    author?: string | undefined;
    /** Only those known to have matched no like and no dislike. */
    matchedNothing?: boolean | undefined;
    /** Only those that score below the cut now. */
    belowCut?: boolean | undefined;
    /** Only those closed from here, which is never the closed lists. */
    closedFrom?: Place | undefined;
    before?: Cursor | undefined;
}

/** Whether a list of names of `mine`, as JSON, holds `name`, whatever its case. */
function holds(names: SQL, name: string): SQL {
    return sql`EXISTS (SELECT 1 FROM json_each(${names}) WHERE lower(value) = lower(${name}))`;
}

/**
 * The stories `username` closed, the latest closed first, fifty from `before` on, with where to ask for the rest. A
 * cluster is one story, as in the closed lists.
 */
export async function closedStories(
    database: Orm,
    username: string,
    {
        closedAs,
        sourceId,
        since,
        until,
        like,
        dislike,
        author,
        matchedNothing = false,
        belowCut = false,
        closedFrom,
        before,
    }: ClosedAsked,
): Promise<{ stories: ClosedStory[]; next: string | null }> {
    const found = await database.all(sql`
        WITH ${mine(username)}
        SELECT * FROM mine
        WHERE ${closedAs === undefined ? sql`mine.closing IN ('read', 'skipped')` : sql`mine.closing = ${closedAs}`}
        AND ${within(sql`mine.closed_at`, since, until)}
        AND ${sourceId === undefined ? sql`1` : sql`mine.source_id = ${sourceId}`}
        AND ${like === undefined ? sql`1` : holds(sql`mine.likes`, like)}
        AND ${dislike === undefined ? sql`1` : holds(sql`mine.dislikes`, dislike)}
        AND ${author === undefined ? sql`1` : holds(sql`mine.authors`, author)}
        AND ${matchedNothing ? sql`json_array_length(mine.likes) = 0 AND json_array_length(mine.dislikes) = 0` : sql`1`}
        AND ${belowCut ? sql`mine.score < ${CUT}` : sql`1`}
        AND ${closedFrom === undefined ? sql`1` : sql`mine.closed_from = ${closedFrom}`}
        AND ${before === undefined ? sql`1` : sql`(mine.closed_at, mine.id) < (${before.closedAt}, ${before.id})`}
        ORDER BY mine.closed_at DESC, mine.id DESC
        LIMIT ${LISTED_MAX + 1}
    `);
    const rows = valibot.parse(LISTED, found);
    const first = rows.slice(0, LISTED_MAX);
    const last = first.at(-1);
    return {
        stories: first.flatMap((row): ClosedStory[] =>
            (row.closing !== 'read' && row.closing !== 'skipped') || row.closed_at === null
                ? []
                : [
                      {
                          ...storyOf(row),
                          closedAs: row.closing,
                          closedOn: dayOf(row.closed_at),
                          ...(row.closed_from !== null && { closedFrom: row.closed_from }),
                          opened: row.cluster_opened === 1,
                      },
                  ],
        ),
        next: rows.length > LISTED_MAX && typeof last?.closed_at === 'string' ? `${last.closed_at}_${last.id}` : null,
    };
}

/** A story the user opened. */
export interface OpenedStory extends Story {
    /** When they last opened it, and where they were when they first did. How often they opened it is not kept. */
    openedOn: Day;
    openedFrom: Place;
    /** How they closed it, or that a story it repeats was closed; not there when neither. */
    closedAs?: ItemState | 'with a story it repeats';
}

/** Which opened stories to list. Each one given narrows the list. */
export interface OpenedAsked {
    /** Only those they have not closed. */
    neverClosed?: boolean | undefined;
    sourceId?: number | undefined;
    /** The days they were last opened on, either of which may be left open. */
    since?: Day | undefined;
    until?: Day | undefined;
    /** Only those first opened from here. */
    openedFrom?: Place | undefined;
    before?: Cursor | undefined;
}

/**
 * The stories `username` is known to have opened, the latest opened first, fifty from `before` on, with where to ask
 * for the rest. Each version of a cluster that they opened is listed.
 */
export async function openedStories(
    database: Orm,
    username: string,
    { neverClosed = false, sourceId, since, until, openedFrom, before }: OpenedAsked,
): Promise<{ stories: OpenedStory[]; next: string | null }> {
    const found = await database.all(sql`
        WITH ${mine(username)}
        SELECT * FROM mine
        WHERE mine.opens > 0
        AND ${neverClosed ? sql`mine.closing IS NULL` : sql`1`}
        AND ${within(sql`mine.opened_at`, since, until)}
        AND ${sourceId === undefined ? sql`1` : sql`mine.source_id = ${sourceId}`}
        AND ${openedFrom === undefined ? sql`1` : sql`mine.opened_from = ${openedFrom}`}
        -- The place to go on from is a moment and an id, as the closed lists have it: here the moment of the open.
        AND ${before === undefined ? sql`1` : sql`(mine.opened_at, mine.id) < (${before.closedAt}, ${before.id})`}
        ORDER BY mine.opened_at DESC, mine.id DESC
        LIMIT ${LISTED_MAX + 1}
    `);
    const rows = valibot.parse(LISTED, found);
    const first = rows.slice(0, LISTED_MAX);
    const last = first.at(-1);
    return {
        stories: first.flatMap((row): OpenedStory[] =>
            row.opened_at === null || row.opened_from === null
                ? []
                : [
                      {
                          ...storyOf(row),
                          openedOn: dayOf(row.opened_at),
                          openedFrom: row.opened_from,
                          ...(row.closing !== null && {
                              closedAs:
                                  row.closing === 'with another' ? ('with a story it repeats' as const) : row.closing,
                          }),
                      },
                  ],
        ),
        next: rows.length > LISTED_MAX && typeof last?.opened_at === 'string' ? `${last.opened_at}_${last.id}` : null,
    };
}
