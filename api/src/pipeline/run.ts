import Anthropic from '@anthropic-ai/sdk';
import { asc, eq } from 'drizzle-orm';
import { orm, schema } from '../db';
import { PARSER_VERSION, parseFeed } from './feed';
import { type Validators, fetchFeed } from './fetch';
import { userAgent } from './http';
import { type ImageOutcome, lookUpPictures } from './images';
import { pooled } from './pool';
import { type ScoringOutcome, scoreItems } from './scoring';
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
    failedFeeds: { source: string; error: string; lastCollected: string | null }[];
    newItems: number;
}

/** What one run did, which is what its log line says. */
export interface RunSummary extends CollectOutcome, ScoringOutcome, ImageOutcome {}

/** What a run can be given. */
export interface RunOptions {
    now?: Date;
    /** In place of the real model, for a test. */
    client?: Pick<Anthropic, 'messages'>;
    /** The names of sources whose items are all scored again, as after a change to the preferences. */
    rescoreSources?: readonly string[];
}

function asError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
}

// A run is three stages, each working from what the database holds rather than from what the stage before did this
// run. So a run picks up whatever an earlier one left undone, a run with nothing new changes nothing, and a stage can
// be tried again on its own, which is how api/src/pipeline/workflow.ts runs them.

/** Asks for one feed and reads it, unless the site says the copy `known` names is still the feed. */
async function pull(feedUrl: string, agent: string, known: Validators | undefined, now: Date): Promise<Collected> {
    const fetched = await fetchFeed(feedUrl, agent, known);
    return fetched.changed ? { ...fetched, items: parseFeed(fetched.xml, now) } : fetched;
}

/**
 * Fetches every active source and stores the items not seen before. A feed is asked for only if it has changed since
 * the copy whose items were last stored, unless the parser has.
 */
export async function collect(env: Env, now: Date): Promise<CollectOutcome> {
    const database = orm(env.DB);
    const agent = userAgent(env.SITE_ORIGIN);
    const { id, name, feedUrl, feedEtag, feedLastModified, feedParser, feedCollectedAt } = schema.source;
    const sources = await database
        .select({ id, name, feedUrl, feedEtag, feedLastModified, feedParser, feedCollectedAt })
        .from(schema.source)
        .where(eq(schema.source.active, true))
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
                lastCollected: source.feedCollectedAt?.slice(0, 10) ?? null,
            });
        }
    }
    return outcome;
}

/** Scores what has no score, and everything from the sources named in `rescoreSources`. */
export async function score(
    env: Env,
    { now = new Date(), client, rescoreSources }: RunOptions,
): Promise<ScoringOutcome> {
    return scoreItems(
        orm(env.DB),
        // A request that hangs is given up on well inside the step's ten minutes, and tried once more.
        client ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 120_000, maxRetries: 1 }),
        now.toISOString().slice(0, 10),
        rescoreSources,
    );
}

/** Finds an image and a site icon for what the page can show and has none. */
export async function picture(env: Env): Promise<ImageOutcome> {
    return lookUpPictures(orm(env.DB), userAgent(env.SITE_ORIGIN));
}

/** One run, start to finish in one call. */
export async function runPipeline(env: Env, options: RunOptions = {}): Promise<RunSummary> {
    const collected = await collect(env, options.now ?? new Date());
    const scoring = await score(env, options);
    return { ...collected, ...scoring, ...(await picture(env)) };
}
