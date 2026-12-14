import { AlreadyRunning, readRuns, startRun } from '../pipeline/runs';
import { failure, json } from '../http/responses';

type RunsEnv = Pick<Env, 'DB' | 'PIPELINE'>;

export async function runs(env: RunsEnv): Promise<Response> {
    return json(await readRuns(env, new Date()));
}

/** Starts a run as the cron trigger would: a plain one, which scores only what is new. */
export async function runNow(env: RunsEnv): Promise<Response> {
    try {
        await startRun(env, 'reader');
    } catch (error) {
        if (error instanceof AlreadyRunning) {
            return failure(409, error.message);
        }
        throw error;
    }
    return new Response(null, { status: 202 });
}
