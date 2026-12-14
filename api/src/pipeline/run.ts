import Anthropic from '@anthropic-ai/sdk';
import { asc, eq } from 'drizzle-orm';
import { orm, schema } from '../db';
import { type FeedItem, type Validators, fetchFeed, parseFeed } from './feed';
import { userAgent } from './http';
import { type ImageOutcome, lookUpPictures } from './images';
import { pooled } from './pool';
import { type ScoringOutcome, scoreItems } from './scoring';
import { storeItems } from './store';

/** Feeds asked at once: as many connections as a Worker may have open. */
const CONCURRENCY = 6;

/** What fetching and storing did. */
export interface CollectOutcome {
    feeds: number;
    /** Feeds whose site said nothing had changed since the copy last collected, so they were not sent or read. */
    unchangedFeeds: number;
    /** Each feed that gave nothing this run, and why. Its source is asked again next run. */
    failedFeeds: { source: string; error: string }[];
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

function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

// A run is three stages, each working from what the database holds rather than from what the stage before did this
// run. So a run picks up whatever an earlier one left undone, a run with nothing new changes nothing, and a stage can
// be tried again on its own, which is how api/src/pipeline/workflow.ts runs them.

/** What asking for one feed gave: its items, word that it has not changed, or why it gave nothing. */
type Pulled = { items: FeedItem[]; validators: Validators } | { error: string } | 'unchanged';

/**
 * Fetches every active source and stores the items not seen before. A feed is asked for only if it has changed since
 * the copy whose items were last stored.
 */
export async function collect(env: Env, now: Date): Promise<CollectOutcome> {
    const database = orm(env.DB);
    const agent = userAgent(env.SITE_ORIGIN);
    const { id, name, feedUrl, feedEtag: etag, feedLastModified: lastModified } = schema.source;
    const sources = await database
        .select({ id, name, feedUrl, etag, lastModified })
        .from(schema.source)
        .where(eq(schema.source.active, true))
        .orderBy(asc(id))
        .all();

    const pulled = await pooled(
        sources,
        CONCURRENCY,
        async (source): Promise<{ source: typeof source; pull: Pulled }> => {
            try {
                const fetched = await fetchFeed(source.feedUrl, agent, source);
                const pull =
                    fetched === null
                        ? 'unchanged'
                        : { items: parseFeed(fetched.xml, now), validators: fetched.validators };
                return { source, pull };
            } catch (error) {
                return { source, pull: { error: message(error) } };
            }
        },
    );

    // One source at a time, in a fixed order, so an item two feeds carry always lands under the same one.
    const failedFeeds: CollectOutcome['failedFeeds'] = [];
    let [unchangedFeeds, newItems] = [0, 0];
    for (const { source, pull } of pulled) {
        if (pull === 'unchanged') {
            unchangedFeeds++;
        } else if ('error' in pull) {
            failedFeeds.push({ source: source.name, error: pull.error });
        } else {
            try {
                newItems += await storeItems(database, source.id, pull.items);
                // Only now, so a feed whose items were not stored is read again next run.
                const { etag: feedEtag, lastModified: feedLastModified } = pull.validators;
                if (feedEtag !== source.etag || feedLastModified !== source.lastModified) {
                    await database
                        .update(schema.source)
                        .set({ feedEtag, feedLastModified })
                        .where(eq(schema.source.id, source.id));
                }
            } catch (error) {
                failedFeeds.push({ source: source.name, error: message(error) });
            }
        }
    }
    return { feeds: sources.length, unchangedFeeds, failedFeeds, newItems };
}

/** Scores what has no score, and everything from the sources named in `rescoreSources`. */
export async function score(
    env: Env,
    { now = new Date(), client, rescoreSources }: RunOptions,
): Promise<ScoringOutcome> {
    return scoreItems(
        orm(env.DB),
        client ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }),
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
