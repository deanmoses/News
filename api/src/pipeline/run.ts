import Anthropic from '@anthropic-ai/sdk';
import { type Day, type SourceKind, dayOf, momentOf, titleOf } from '@news/shared';
import { and, asc } from 'drizzle-orm';
import { orm, isAmong, schema } from '../db';
import { isFollowed } from '../settings/feeds';
import { type AppleOutcome, lookUpAppleLinks } from './apple';
import { type FeedItem, PARSER_VERSION, parseFeed } from './feed';
import { type Validators, fetchFeed } from './fetch';
import { type GroupingOutcome, groupItems } from './grouping';
import { mayPass, userAgent } from './http';
import { type ImageOutcome, lookUpPictures } from './images';
import { pooled } from './pool';
import { type Retry, isRetryDue, keepFailure, retriesOf, settle } from './retries';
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
    /** Feeds not asked: they answered within the hour, or failed and are to be asked later. */
    freshFeeds: number;
    /** Feeds whose site said nothing had changed since the copy last collected, so they were not sent or read. */
    unchangedFeeds: number;
    /**
     * Each feed that was asked and gave nothing, why, and the day it last answered, null if it never has. It is for the
     * log: what a user is told, and when the feed is asked again, is kept with the feed (./retries.ts).
     */
    failedFeeds: { source: string; error: string; lastCollected: Day | null }[];
    /** Items the database did not have. */
    itemsStored: number;
    /** The ids of the feeds that brought those. */
    brought: number[];
}

/** What one user's run did, which is what its log line says. */
export interface RunSummary extends CollectOutcome, AppleOutcome, RunScoringOutcome, GroupingOutcome, ImageOutcome {
    /** Whether it was for some of their feeds alone, as those they had just followed, and left the others unasked. */
    isPartial?: true;
}

/** What a run for everyone did, the daily one or the hourly one. */
export interface SharedSummary extends CollectOutcome, AppleOutcome, Partial<GroupingOutcome> {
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

/** What a run's two rounds of fetching did between them. */
export function bothCollected(one: CollectOutcome, other: CollectOutcome): CollectOutcome {
    return {
        feeds: one.feeds + other.feeds,
        freshFeeds: one.freshFeeds + other.freshFeeds,
        unchangedFeeds: one.unchangedFeeds + other.unchangedFeeds,
        failedFeeds: [...one.failedFeeds, ...other.failedFeeds],
        itemsStored: one.itemsStored + other.itemsStored,
        brought: [...new Set([...one.brought, ...other.brought])],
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
        faults: [...one.faults, ...other.faults],
    };
}

// A user's run is five stages, each working from what the database holds rather than from what the stage before did this
// run. So a run picks up whatever an earlier one left undone, a run with nothing new changes nothing, and a stage can
// be tried again on its own, which is how api/src/pipeline/workflow.ts runs them.

/**
 * Asks for one feed and reads it, unless the site says the copy `known` names is still the feed. Leaves out the feed's text,
 * which parseFeed() says why not to hold.
 */
async function pull(
    { feedUrl, kind }: { feedUrl: string; kind: SourceKind },
    agent: string,
    known: Validators | undefined,
    now: Date,
): Promise<Copy> {
    const fetched = await fetchFeed(feedUrl, agent, known);
    if (!fetched.changed) {
        return fetched;
    }
    const items: FeedItem[] = parseFeed(fetched.xml, now);
    // Only an article's feed names the people it is by: a video's names its channel, a podcast's its show.
    return {
        changed: true,
        items: kind === 'read' ? items : items.map((item) => ({ ...item, authors: null })),
        validators: fetched.validators,
    };
}

/**
 * Whether a feed is to be asked at `now`, whoever's run it is: not one that answered within the hour, unless another
 * parser read it, nor one that failed and whose next try, `retry`, is yet to come.
 */
export function isDue(
    { feedCollectedAt, feedParser }: Pick<typeof schema.source.$inferSelect, 'feedCollectedAt' | 'feedParser'>,
    retry: Retry | undefined,
    now: Date,
): boolean {
    if (retry !== undefined) {
        return isRetryDue(retry, now);
    }
    const freshSince = momentOf(new Date(now.getTime() - FRESH_MS));
    return feedCollectedAt === null || feedCollectedAt <= freshSince || feedParser !== PARSER_VERSION;
}

/**
 * Fetches every source that `username` follows, or that anyone does when it is null, and stores the items not seen
 * before. Only one that is due is asked (isDue()), and only for what has changed since the copy whose items were last
 * stored, unless another version of the parser read that. What fails is the feed's own trouble, kept with it.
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
    const { id, name, section, kind, feedUrl, feedEtag, feedLastModified, feedParser, feedCollectedAt } = schema.source;
    const sources = await database
        .select({ id, name, section, kind, feedUrl, feedEtag, feedLastModified, feedParser, feedCollectedAt })
        .from(schema.source)
        .where(and(isFollowed(database, username), only === undefined ? undefined : isAmong(id, only)))
        .orderBy(asc(id))
        .all();
    const retries = await retriesOf(database, 'feed');
    const due = sources.filter((source) => isDue(source, retries.get(source.id), now));

    // A feed that fails is kept as its error, so that one does not stop the rest.
    const pulled = await pooled(due, CONCURRENCY, async (source) => {
        try {
            // What another version of the parser read is asked for whole, to be read by this one.
            const known =
                source.feedParser === PARSER_VERSION
                    ? { etag: source.feedEtag, lastModified: source.feedLastModified }
                    : undefined;
            return { source, feed: await pull(source, agent, known, now) };
        } catch (error) {
            return { source, feed: { error } };
        }
    });

    // One source at a time, in a fixed order, so an item two feeds carry always lands under the same one.
    const outcome: CollectOutcome = {
        feeds: sources.length,
        freshFeeds: sources.length - due.length,
        unchangedFeeds: 0,
        failedFeeds: [],
        itemsStored: 0,
        brought: [],
    };
    for (const { source, feed } of pulled) {
        try {
            if ('error' in feed) {
                throw feed.error;
            }
            const stored = await storeFeed(database, source, feed, now);
            if (retries.has(source.id)) {
                await settle(database, source.id, 'feed');
            }
            outcome.itemsStored += stored;
            outcome.unchangedFeeds += feed.changed ? 0 : 1;
            if (stored > 0) {
                outcome.brought.push(source.id);
            }
        } catch (error) {
            const said = error instanceof Error ? error.message : String(error);
            const trouble = { error: said, mayPass: mayPass(error), now };
            await keepFailure(database, { sourceId: source.id, subject: 'feed' }, trouble);
            outcome.failedFeeds.push({
                source: titleOf(source),
                error: said,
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

/** Stores as clusters the items that repeat one another, when some have not been looked at or `group` asks for it. */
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
