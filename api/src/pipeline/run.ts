import Anthropic from '@anthropic-ai/sdk';
import { type Day, dayOf } from '@news/shared';
import { asc } from 'drizzle-orm';
import { orm, schema } from '../db';
import { isFollowed } from '../settings/feeds';
import { type AppleOutcome, lookUpAppleLinks } from './apple';
import { PARSER_VERSION, parseFeed } from './feed';
import { type Validators, fetchFeed } from './fetch';
import { type GroupingOutcome, NOT_GROUPED, groupItems } from './grouping';
import { userAgent } from './http';
import { type ImageOutcome, lookUpPictures } from './images';
import { pooled } from './pool';
import { type Attempt, type ScoringOutcome, planScoring, scorePlanned } from './scoring';
import { type Collected, storeFeed } from './store';

/** Feeds asked at once: as many connections as a Worker may have open. */
const CONCURRENCY = 6;

/** What fetching and storing did. */
export interface CollectOutcome {
    feeds: number;
    /** Feeds whose site said nothing had changed since the copy last collected, so they were not sent or read. */
    unchangedFeeds: number;
    /**
     * Each feed that gave nothing this run, why, and the day it last answered, null if it never has. Its source is
     * asked again next run.
     */
    failedFeeds: { source: string; error: string; lastCollected: Day | null }[];
    newItems: number;
}

/** What one run did, which is what its log line says. */
export interface RunSummary extends CollectOutcome, ScoringOutcome, GroupingOutcome, AppleOutcome, ImageOutcome {}

/** What a run can be given. */
export interface RunOptions {
    now?: Date;
    /** In place of the real model, for a test. */
    client?: Pick<Anthropic, 'messages'>;
    /** The names of sources whose items are all scored again, as after a change to their stance. */
    rescoreSources?: readonly string[];
    /**
     * The reader for whom everything the reading view could still show is scored again, as after a change to the
     * preferences.
     */
    rescoreReadingView?: string | undefined;
    /** The ids of items scored again, as those that a change to one like or dislike bears on. */
    rescoreItems?: readonly string[];
    /** Whether to look for repeats even when the run scores nothing, as after a change to the grouping. */
    group?: boolean;
}

function asError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
}

// A run is five stages, each working from what the database holds rather than from what the stage before did this
// run. So a run picks up whatever an earlier one left undone, a run with nothing new changes nothing, and a stage can
// be tried again on its own, which is how api/src/pipeline/workflow.ts runs them.

/** Asks for one feed and reads it, unless the site says the copy `known` names is still the feed. */
async function pull(feedUrl: string, agent: string, known: Validators | undefined, now: Date): Promise<Collected> {
    const fetched = await fetchFeed(feedUrl, agent, known);
    return fetched.changed ? { ...fetched, items: parseFeed(fetched.xml, now) } : fetched;
}

/**
 * Fetches every source that anyone follows and stores the items not seen before. A feed is asked for only if it has
 * changed since the copy whose items were last stored, unless the parser has.
 */
export async function collect(env: Env, now: Date): Promise<CollectOutcome> {
    const database = orm(env.DB);
    const agent = userAgent(env.SITE_ORIGIN);
    const { id, name, feedUrl, feedEtag, feedLastModified, feedParser, feedCollectedAt } = schema.source;
    const sources = await database
        .select({ id, name, feedUrl, feedEtag, feedLastModified, feedParser, feedCollectedAt })
        .from(schema.source)
        .where(isFollowed(database))
        .orderBy(asc(id))
        .all();

    // A feed that fails is kept as its error, so that one does not stop the rest.
    const pulled = await pooled(sources, CONCURRENCY, async (source) => {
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
    const outcome: CollectOutcome = { feeds: sources.length, unchangedFeeds: 0, failedFeeds: [], newItems: 0 };
    for (const { source, feed } of pulled) {
        try {
            if (feed instanceof Error) {
                throw feed;
            }
            outcome.newItems += await storeFeed(database, source.id, feed, now);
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

/** The real model. A request that hangs is given up on well inside a step's ten minutes, and tried once more. */
export function model(env: Pick<Env, 'ANTHROPIC_API_KEY'>): Anthropic {
    return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 120_000, maxRetries: 1 });
}

/** Decides what to score: what has no score, and whatever the options that begin `rescore` name. */
export async function plan(
    env: Env,
    { now = new Date(), rescoreSources, rescoreReadingView, rescoreItems }: RunOptions,
): ReturnType<typeof planScoring> {
    return planScoring(orm(env.DB), now, {
        sources: rescoreSources,
        readingView: rescoreReadingView,
        items: rescoreItems,
    });
}

/** Scores what was planned, each item in an attempt of its own. */
export async function score(
    env: Env,
    planned: Awaited<ReturnType<typeof planScoring>>,
    attempt: Attempt,
    { now = new Date(), client }: RunOptions = {},
): Promise<ScoringOutcome> {
    return scorePlanned(orm(env.DB), client ?? model(env), now, planned, attempt);
}

/**
 * Stores as stories the items that repeat one another, when the run scored something or `group` asks for it. This is
 * the one stage that goes by what the stage before it did: nothing in the database says which items it has yet to
 * look at, and a day on which nothing was scored has nothing new to find.
 */
export async function group(
    env: Env,
    scoring: Pick<ScoringOutcome, 'scored'>,
    { now = new Date(), client, group: isAsked = false }: RunOptions,
): Promise<GroupingOutcome> {
    return scoring.scored > 0 || isAsked ? groupItems(orm(env.DB), client ?? model(env), now) : NOT_GROUPED;
}

/** Links each podcast episode that could make the cut to its page in Apple Podcasts, when Apple lists it. */
export async function linkToApple(env: Env, now = new Date()): Promise<AppleOutcome> {
    return lookUpAppleLinks(orm(env.DB), userAgent(env.SITE_ORIGIN), now);
}

/** Finds an image and a site icon for what made the cut and has none. */
export async function picture(env: Env): Promise<ImageOutcome> {
    return lookUpPictures(orm(env.DB), userAgent(env.SITE_ORIGIN));
}

/** One run, start to finish in one call. */
export async function runPipeline(env: Env, options: RunOptions = {}): Promise<RunSummary> {
    const collected = await collect(env, options.now ?? new Date());
    const scoring = await score(env, await plan(env, options), async (_name, work) => work(), options);
    const grouping = await group(env, scoring, options);
    const apple = await linkToApple(env, options.now);
    return { ...collected, ...scoring, ...grouping, ...apple, ...(await picture(env)) };
}
