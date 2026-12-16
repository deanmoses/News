import { RUN_BODY, type RescoreCount } from '@news/shared';
import { inArray } from 'drizzle-orm';
import { type Orm, orm, schema } from '../db';
import { parsedBody } from '../http/body';
import { failure, json } from '../http/responses';
import { readRuns } from '../pipeline/health';
import { AlreadyRunning, startRun } from '../pipeline/runs';
import { centsFor, countRescored } from '../pipeline/scoring';

type RunsEnv = Pick<Env, 'DB' | 'PIPELINE'>;

export async function runs(env: RunsEnv, username: string): Promise<Response> {
    return json(await readRuns(env, username, new Date()));
}

/** The names of the sources with `ids`, or null when one of them is no source. The pipeline rescores by name. */
async function sourceNames(database: Orm, ids: readonly number[]): Promise<string[] | null> {
    const { source } = schema;
    const found = await database
        .select({ id: source.id, name: source.name })
        .from(source)
        .where(inArray(source.id, [...ids]))
        .all();
    return new Set(ids).size === found.length ? [...new Set(found.map(({ name }) => name))] : null;
}

/**
 * Starts a run for the user alone. A plain one scores only what is new to them; one given `rescore` also scores again
 * what that names. No change to a setting does this on its own: the user asks, having been told what it costs.
 */
export async function runNow(request: Request, env: RunsEnv, username: string): Promise<Response> {
    const body = await parsedBody(request, RUN_BODY);
    if ('response' in body) {
        return body.response;
    }
    const { rescore } = body.output;
    const names = typeof rescore === 'object' ? await sourceNames(orm(env.DB), rescore.sources) : [];
    if (names === null) {
        return failure(400, 'No such source');
    }
    try {
        const wanted = { sources: names, readingView: rescore === 'readingView' };
        await startRun(env, username, { startedBy: 'user' }, rescore === undefined ? {} : { rescore: wanted });
    } catch (error) {
        if (error instanceof AlreadyRunning) {
            return failure(409, error.message);
        }
        throw error;
    }
    return new Response(null, { status: 202 });
}

function counted(items: number): Response {
    return json({ items, cents: centsFor(items) } satisfies RescoreCount);
}

/**
 * How many items a rescore would score again: of the whole reading view with `scope=readingView`, or of the sources
 * whose ids `sources` lists between commas; and about what it would cost.
 */
export async function rescoreCount(
    env: RunsEnv,
    username: string,
    scope: string | undefined,
    sources: string | undefined,
): Promise<Response> {
    const database = orm(env.DB);
    if (scope === 'readingView' && sources === undefined) {
        return counted(await countRescored(database, { username, readingView: true }, new Date()));
    }
    if (scope !== undefined || sources === undefined || !/^\d{1,15}(?:,\d{1,15})*$/v.test(sources)) {
        return failure(400, 'Give scope=readingView, or sources as ids between commas');
    }
    const names = await sourceNames(database, sources.split(',').map(Number));
    if (names === null) {
        return failure(400, 'No such source');
    }
    return counted(await countRescored(database, { username, sources: names }, new Date()));
}
