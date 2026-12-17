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

/** Whether each of `ids` is a source's. */
async function areSources(database: Orm, ids: readonly number[]): Promise<boolean> {
    return (await database.$count(schema.source, inArray(schema.source.id, [...ids]))) === new Set(ids).size;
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
    const ids = typeof rescore === 'object' ? rescore.sources : [];
    if (!(await areSources(orm(env.DB), ids))) {
        return failure(400, 'No such source');
    }
    try {
        const wanted = { sources: ids, readingView: rescore === 'readingView' };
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
    const ids = sources.split(',').map(Number);
    if (!(await areSources(database, ids))) {
        return failure(400, 'No such source');
    }
    return counted(await countRescored(database, { username, sources: ids }, new Date()));
}
