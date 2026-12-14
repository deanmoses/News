import Anthropic from '@anthropic-ai/sdk';
import { asc, eq } from 'drizzle-orm';
import { orm, schema } from '../db';
import { type FeedItem, fetchFeed, parseFeed, userAgent } from './feed';
import { type ImageOutcome, lookUpPictures } from './images';
import { pooled } from './pool';
import { type ScoringOutcome, scoreUnscored } from './scoring';
import { storeItems } from './store';

/** Feeds asked at once: as many connections as a Worker may have open. */
const CONCURRENCY = 6;

/** What one run did, which is what its log line says. */
export interface RunSummary extends ScoringOutcome, ImageOutcome {
    feeds: number;
    /** Each feed that gave nothing this run, and why. Its source is asked again next run. */
    failedFeeds: { source: string; error: string }[];
    newItems: number;
}

/** What a run can be given in place of the real thing, for a test. */
export interface RunOptions {
    now?: Date;
    client?: Pick<Anthropic, 'messages'>;
}

function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * One run of the pipeline: fetch every active source, store the items not seen before, score what has no score, and
 * find pictures for what the page can show. Each stage works from what the database holds, not from what the stage
 * before did this run, so a run picks up whatever an earlier one left undone, and a run with nothing new changes
 * nothing.
 */
export async function runPipeline(env: Env, { now = new Date(), client }: RunOptions = {}): Promise<RunSummary> {
    const database = orm(env.DB);
    const agent = userAgent(env.SITE_ORIGIN);
    const sources = await database
        .select({ id: schema.source.id, name: schema.source.name, feedUrl: schema.source.feedUrl })
        .from(schema.source)
        .where(eq(schema.source.active, true))
        .orderBy(asc(schema.source.id))
        .all();

    const pulled = await pooled(sources, CONCURRENCY, async (source): Promise<FeedItem[] | { error: string }> => {
        try {
            return parseFeed(await fetchFeed(source.feedUrl, agent), now);
        } catch (error) {
            return { error: message(error) };
        }
    });

    // One source at a time, in a fixed order, so an item two feeds carry always lands under the same one.
    const failedFeeds: RunSummary['failedFeeds'] = [];
    let newItems = 0;
    for (const [index, source] of sources.entries()) {
        const items = pulled[index] ?? [];
        if (!Array.isArray(items)) {
            failedFeeds.push({ source: source.name, error: items.error });
            continue;
        }
        try {
            newItems += await storeItems(database, source.id, items);
        } catch (error) {
            failedFeeds.push({ source: source.name, error: message(error) });
        }
    }

    const scoring = await scoreUnscored(
        database,
        client ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }),
        now.toISOString().slice(0, 10),
    );
    const pictures = await lookUpPictures(database, agent);
    return { feeds: sources.length, failedFeeds, newItems, ...scoring, ...pictures };
}
