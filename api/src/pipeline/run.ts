import Anthropic from '@anthropic-ai/sdk';
import { type Day, dayOf, momentOf } from '@news/shared';
import { and, asc, sql } from 'drizzle-orm';
import { orm, schema } from '../db';
import { followedBy, isFollowed } from '../settings/feeds';
import { type AppleOutcome, lookUpAppleLinks } from './apple';
import { PARSER_VERSION, parseFeed } from './feed';
import { type Validators, fetchFeed } from './fetch';
import { type GroupingOutcome, groupItems } from './grouping';
import { userAgent } from './http';
import { type ImageOutcome, lookUpPictures } from './images';
import { pooled } from './pool';
import { type Again, type Attempt, type RunScoringOutcome, planScoring, scorePlanned } from './scoring';
import { total } from './score';
import { type Collected as Copy, storeFeed } from './store';

/** Feeds asked at once: as many connections as a Worker may have open. */
const CONCURRENCY = 6;
/** How long after a feed answered it is not asked again, whoever's run it was. */
const FRESH_MS = 60 * 60 * 1000;

/** What fetching and storing did. */
export interface CollectOutcome {
    feeds: number;
    /** Feeds not asked, since they answered within the hour. */
    freshFeeds: number;
    /** Feeds whose site said nothing had changed since the copy last collected, so they were not sent or read. */
    unchangedFeeds: number;
    /**
     * Each feed that gave nothing this run, why, and the day it last answered, null if it never has. Its source is
     * asked again next run.
     */
    failedFeeds: { source: string; error: string; lastCollected: Day | null }[];
    /** Items the database did not have. */
    itemsStored: number;
}

/**
 * What became of a user's feeds: all of what their run did with them, or what the daily run hands to the run it starts
 * for them, having asked the sites and Apple for everyone.
 */
export type Collection = Pick<CollectOutcome, 'feeds' | 'failedFeeds'> & Pick<AppleOutcome, 'appleFailed'>;

/** What one user's run did, which is what its log line says. The rest of collecting is missing when it was handed over. */
export type RunSummary = Collection &
    Partial<CollectOutcome & AppleOutcome> &
    RunScoringOutcome &
    GroupingOutcome &
    ImageOutcome & {
        /** Whether it asked only the feeds they had just followed, and so says nothing of their others. */
        justFollowed?: true;
    };

/** What the daily run did, which is for everyone. */
export interface DailySummary extends CollectOutcome, AppleOutcome, Partial<GroupingOutcome> {
    /** The users it started a run for. One whose own run was going was left to that. */
    runsStarted: string[];
}

/** What a user's run can be given. */
export interface RunOptions {
    now?: Date;
    /** In place of the real model, for a test. */
    client?: Pick<Anthropic, 'messages'>;
    /** What is scored again though it has a score. */
    rescore?: Again | undefined;
    /** Whether to look for repeats even when there is nothing new among them, as after a change to the grouping. */
    group?: boolean;
}

/** What a user's run did with their feeds: without the rest when the daily run handed it over. */
export type Collected = Pick<CollectOutcome, 'feeds' | 'failedFeeds'> & Partial<CollectOutcome>;

/** What a run's two rounds of fetching did between them. */
export function bothCollected(one: Collected, other: CollectOutcome): Collected {
    return {
        feeds: one.feeds + other.feeds,
        freshFeeds: (one.freshFeeds ?? 0) + other.freshFeeds,
        unchangedFeeds: (one.unchangedFeeds ?? 0) + other.unchangedFeeds,
        failedFeeds: [...one.failedFeeds, ...other.failedFeeds],
        itemsStored: (one.itemsStored ?? 0) + other.itemsStored,
    };
}

/** What a run's two rounds of scoring did between them. */
export function bothScored(one: RunScoringOutcome, other: RunScoringOutcome): RunScoringOutcome {
    return {
        ...total([one, other]),
        newItems: one.newItems + other.newItems,
        scored: one.scored + other.scored,
        unscored: one.unscored + other.unscored,
        stopped: [...new Set([...one.stopped, ...other.stopped])],
    };
}

function asError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
}

// A user's run is five stages, each working from what the database holds rather than from what the stage before did this
// run. So a run picks up whatever an earlier one left undone, a run with nothing new changes nothing, and a stage can
// be tried again on its own, which is how api/src/pipeline/workflow.ts runs them.

/** Asks for one feed and reads it, unless the site says the copy `known` names is still the feed. */
async function pull(feedUrl: string, agent: string, known: Validators | undefined, now: Date): Promise<Copy> {
    const fetched = await fetchFeed(feedUrl, agent, known);
    return fetched.changed ? { ...fetched, items: parseFeed(fetched.xml, now) } : fetched;
}

/** Whether a feed is to be asked at `now`: not one that answered within the hour, unless another parser read it. */
export function isDue(
    { feedCollectedAt, feedParser }: Pick<typeof schema.source.$inferSelect, 'feedCollectedAt' | 'feedParser'>,
    now: Date,
): boolean {
    const freshSince = momentOf(new Date(now.getTime() - FRESH_MS));
    return feedCollectedAt === null || feedCollectedAt <= freshSince || feedParser !== PARSER_VERSION;
}

/**
 * Fetches every source that `username` follows, or that anyone does when it is null, and stores the items not seen
 * before. One that answered within the hour is not asked. Of the others, a feed is asked for only if it has changed
 * since the copy whose items were last stored. Neither holds for what another version of the parser read.
 *
 * @param only - The ids of the sources to fetch of those, as the ones just followed; all of them without it.
 */
export async function collect(
    env: Env,
    username: string | null,
    now: Date,
    only?: readonly number[],
): Promise<CollectOutcome> {
    const database = orm(env.DB);
    const agent = userAgent(env.SITE_ORIGIN);
    const { id, name, feedUrl, feedEtag, feedLastModified, feedParser, feedCollectedAt } = schema.source;
    const sources = await database
        .select({ id, name, feedUrl, feedEtag, feedLastModified, feedParser, feedCollectedAt })
        .from(schema.source)
        .where(
            and(
                isFollowed(database, username),
                // One value however many there are, since D1 takes a hundred in a statement.
                only === undefined ? undefined : sql`${id} IN (SELECT value FROM json_each(${JSON.stringify(only)}))`,
            ),
        )
        .orderBy(asc(id))
        .all();
    const due = sources.filter((source) => isDue(source, now));

    // A feed that fails is kept as its error, so that one does not stop the rest.
    const pulled = await pooled(due, CONCURRENCY, async (source) => {
        try {
            // What another version of the parser read is asked for whole, to be read by this one.
            const known =
                source.feedParser === PARSER_VERSION
                    ? { etag: source.feedEtag, lastModified: source.feedLastModified }
                    : undefined;
            return { source, feed: await pull(source.feedUrl, agent, known, now) };
        } catch (error) {
            return { source, feed: asError(error) };
        }
    });

    // One source at a time, in a fixed order, so an item two feeds carry always lands under the same one.
    const outcome: CollectOutcome = {
        feeds: sources.length,
        freshFeeds: sources.length - due.length,
        unchangedFeeds: 0,
        failedFeeds: [],
        itemsStored: 0,
    };
    for (const { source, feed } of pulled) {
        try {
            if (feed instanceof Error) {
                throw feed;
            }
            outcome.itemsStored += await storeFeed(database, source.id, feed, now);
            outcome.unchangedFeeds += feed.changed ? 0 : 1;
        } catch (error) {
            outcome.failedFeeds.push({
                source: source.name,
                error: asError(error).message,
                lastCollected: source.feedCollectedAt === null ? null : dayOf(source.feedCollectedAt),
            });
        }
    }
    return outcome;
}

/** What `username` is told of feeds collected for everyone: those of their own, by name, as a user sees them. */
export async function shareOf(env: Env, username: string, all: Collection): Promise<Collection> {
    const follows = await followedBy(orm(env.DB), username);
    const names = new Set(follows.map(({ name }) => name));
    const isTheirs = ({ source }: { source: string }): boolean => names.has(source);
    return {
        feeds: follows.length,
        failedFeeds: all.failedFeeds.filter(isTheirs),
        appleFailed: all.appleFailed.filter(isTheirs),
    };
}

/** The real model. A request that hangs is given up on well inside a step's ten minutes, and tried once more. */
export function model(env: Pick<Env, 'ANTHROPIC_API_KEY'>): Anthropic {
    return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 120_000, maxRetries: 1 });
}

/** Decides what to score for `username`: what waits for a score, and what `rescore` names. */
export async function plan(
    env: Env,
    username: string,
    { now = new Date(), rescore }: RunOptions = {},
): ReturnType<typeof planScoring> {
    return planScoring(orm(env.DB), username, now, rescore);
}

/** Scores what was planned, each item in an attempt of its own. */
export async function score(
    env: Env,
    planned: Awaited<ReturnType<typeof planScoring>>,
    attempt: Attempt,
    { client }: RunOptions = {},
): Promise<RunScoringOutcome> {
    return scorePlanned(orm(env.DB), client ?? model(env), planned, attempt);
}

/** Stores as stories the items that repeat one another, when some have not been looked at or `group` asks for it. */
export async function group(
    env: Env,
    { now = new Date(), client, group: isForced = false }: RunOptions,
): Promise<GroupingOutcome> {
    return groupItems(orm(env.DB), client ?? model(env), now, isForced);
}

/**
 * Links each podcast episode that could make the cut to its page in Apple Podcasts, when Apple lists it: those of the
 * podcasts that `username` follows, or everyone's when it is null.
 */
export async function linkToApple(env: Env, username: string | null, now = new Date()): Promise<AppleOutcome> {
    return lookUpAppleLinks(orm(env.DB), userAgent(env.SITE_ORIGIN), now, username);
}

/** Finds an image and a site icon for what made the cut for `username` and has none. */
export async function picture(env: Env, username: string, now = new Date()): Promise<ImageOutcome> {
    return lookUpPictures(orm(env.DB), userAgent(env.SITE_ORIGIN), username, now);
}

/** One user's run, start to finish in one call, with nothing to keep it from another's. */
export async function runPipeline(env: Env, username: string, options: RunOptions = {}): Promise<RunSummary> {
    const collected = await collect(env, username, options.now ?? new Date());
    const planned = await plan(env, username, options);
    const scoring = await score(env, planned, async (_name, work) => work(), options);
    const grouping = await group(env, options);
    const apple = await linkToApple(env, username, options.now);
    return { ...collected, ...scoring, ...grouping, ...apple, ...(await picture(env, username, options.now)) };
}
