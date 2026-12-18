import {
    type Closed,
    type ItemState,
    MOMENT,
    type Moment,
    SOURCE_KIND,
    type SourceKind,
    type TaughtAct,
    type TimesDone,
} from '@news/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import * as valibot from 'valibot';
import { type Orm, schema } from '../db';
import { versionIds, versionsIn } from './clusters';
import { shownItems } from './link';
import { readers } from './people';

/** How many closed items one request answers. */
const CLOSED_MAX = 100;

/** A place in the list of closed items: the last one already answered. */
export interface Cursor {
    closedAt: Moment;
    id: string;
}

const CURSOR = /^(?<closedAt>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)_(?<id>.+)$/v;

/** The place `before` names, or undefined when it names none. */
export function parsedCursor(before: string): Cursor | undefined {
    const { closedAt, id } = CURSOR.exec(before)?.groups ?? {};
    const moment = valibot.safeParse(MOMENT, closedAt);
    return id === undefined || !moment.success ? undefined : { closedAt: moment.output, id };
}

/**
 * The items of one closed list of one tab, those closed before `before` when it is given. Closing an item closes every
 * version of its cluster, so a cluster is one row in each tab it has a version in, as it was when it was open: the version
 * there closed last and, of those closed together, the best scored, which is the one the tab showed, and it is listed by
 * what was done with that one. Only a scored item is ever shown to be closed, so only those are read.
 */
function closedItems(database: Orm, username: string, state: ItemState, tab: SourceKind, before: Cursor | null) {
    const { itemState, score, source, clusterItem } = schema;
    return shownItems(
        database,
        username,
        and(
            eq(itemState.state, state),
            eq(source.kind, tab),
            before === null
                ? undefined
                : sql`(${itemState.updatedAt}, ${itemState.itemId}) < (${before.closedAt}, ${before.id})`,
            sql`NOT EXISTS (
                    SELECT 1 FROM item_state other
                    JOIN story_item other_version ON other_version.item_id = other.item_id
                    JOIN score other_score ON other_score.item_id = other.item_id
                        AND other_score.username = other.username
                    JOIN item other_item ON other_item.id = other.item_id
                    JOIN source other_source ON other_source.id = other_item.source_id
                    WHERE other_version.story_id = ${clusterItem.clusterId}
                    AND other.username = ${username}
                    AND other_source.kind = ${tab}
                    AND (other.updated_at, other_score.score, other.item_id)
                        > (${itemState.updatedAt}, ${score.score}, ${itemState.itemId})
                )`,
        ),
    );
}

/** What the reading view says of all the user has closed. */
interface ClosedSoFar {
    /** The tabs in which each closed list has anything in it. */
    hasClosed: Record<ItemState, SourceKind[]>;
    /** How many times they have done each thing they are told the meaning of, counted no further than `TAUGHT_AFTER`. */
    timesDone: TimesDone;
}

/** The rows that say how many times the user has done each thing they are told the meaning of. */
export function timesDoneRows(database: Orm, username: string) {
    const { timesDone } = schema;
    return database
        .select({ act: timesDone.act, times: timesDone.times })
        .from(timesDone)
        .where(eq(timesDone.username, username));
}

/** How many times that is of each, from its rows: none where there is no row. */
export function timesDoneOf(rows: readonly { act: TaughtAct; times: number }[]): TimesDone {
    const none = { read: 0, skipped: 0, restore: 0, retract: 0 };
    return { ...none, ...Object.fromEntries(rows.map(({ act, times }) => [act, times])) };
}

/**
 * The tabs in which each closed list has anything in it, and how many times the user has closed and restored. It is asked in one call,
 * since a Worker has at most six waiting on the database at a time and the rest queue behind them.
 */
export async function allClosed(database: Orm, username: string): Promise<ClosedSoFar> {
    const any = (state: ItemState, tab: SourceKind) => closedItems(database, username, state, tab, null).limit(1);
    const [articles, videos, episodes, notArticles, notVideos, notEpisodes, done] = await database.batch([
        any('read', 'read'),
        any('read', 'watch'),
        any('read', 'listen'),
        any('skipped', 'read'),
        any('skipped', 'watch'),
        any('skipped', 'listen'),
        timesDoneRows(database, username),
    ]);
    const tabs = (found: Record<SourceKind, readonly unknown[]>): SourceKind[] =>
        SOURCE_KIND.options.filter((tab) => found[tab].length > 0);
    return {
        hasClosed: {
            read: tabs({ read: articles, watch: videos, listen: episodes }),
            skipped: tabs({ read: notArticles, watch: notVideos, listen: notEpisodes }),
        },
        timesDone: timesDoneOf(done),
    };
}

/** What the user read of one tab, or what they would not, the latest first, a hundred from `before` on. */
export async function readClosed(
    database: Orm,
    username: string,
    state: ItemState,
    tab: SourceKind,
    before: Cursor | null,
): Promise<Closed> {
    const { itemState } = schema;
    const found = await closedItems(database, username, state, tab, before)
        .orderBy(desc(itemState.updatedAt), desc(itemState.itemId))
        .limit(CLOSED_MAX + 1)
        .all();
    // Each row was closed `state`, as the query asked.
    const rows = found.slice(0, CLOSED_MAX).map((row) => ({ ...row, state, closedAt: row.closedAt ?? row.seenAt }));
    const last = rows.at(-1);

    // Those the user closed and no more, since they are what restoring the cluster restores. One may be without a score of theirs.
    const isClosed = sql`EXISTS (
        SELECT 1 FROM item_state closed
        WHERE closed.item_id = ${schema.clusterItem.itemId} AND closed.username = ${username}
    )`;
    const idsOf = versionIds(await versionsIn(database, rows, isClosed));
    const readBy = await readers(
        database,
        username,
        rows.map(({ id }) => id),
    );

    return {
        items: rows.map((row) => ({
            id: row.id,
            ids: idsOf(row),
            tab: row.tab,
            link: row.link,
            title: row.title,
            source: row.source,
            publishedOn: row.publishedOn,
            state: row.state,
            closedAt: row.closedAt,
            readBy: readBy(row.id),
        })),
        next: found.length > CLOSED_MAX && last !== undefined ? `${last.closedAt}_${last.id}` : null,
    };
}
