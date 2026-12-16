import { type ReadingView, TRIAL_BODY, type Trial } from '@news/shared';
import { orm } from '../db';
import { parsedBody } from '../http/body';
import { failure, json } from '../http/responses';
import { buildReadingView } from '../reading-view/read';
import { readHealth } from '../pipeline/health';
import { type UserActor, Refused } from '../settings/changes';
import { acceptTrial, readTrial, rejectTrial, startTrial, trialId } from '../trial/trial';

type TrialEnv = Pick<Env, 'DB' | 'TRIAL'>;

const NO_TRIAL = 'There is no trial';

/** Starts a trial of the proposal the body holds, and answers it as it starts: scoring. */
export async function start(request: Request, env: TrialEnv, username: string): Promise<Response> {
    const body = await parsedBody(request, TRIAL_BODY);
    if ('response' in body) {
        return body.response;
    }
    try {
        return json((await startTrial(env, username, body.output)) satisfies Trial, 202);
    } catch (error) {
        if (error instanceof Refused) {
            return failure(error.status, error.message);
        }
        throw error;
    }
}

/** The user's trial: how it stands and, once scored, what it would change of the reading view. */
export async function trial(env: TrialEnv, username: string): Promise<Response> {
    const found = await readTrial(orm(env.DB), username, new Date());
    return found === null ? failure(404, NO_TRIAL) : json(found satisfies Trial);
}

/** The reading view as it would be under the user's trial, in the shape of the reading view itself. */
export async function trialReadingView(env: TrialEnv, username: string): Promise<Response> {
    const database = orm(env.DB);
    const id = await trialId(database, username);
    if (id === null) {
        return failure(404, NO_TRIAL);
    }
    const [read, run] = await Promise.all([
        buildReadingView(database, username, id),
        readHealth(database, username, new Date()),
    ]);
    return json({ ...read, isComing: false, run } satisfies ReadingView);
}

/** Rejects the user's trial, which removes it. */
export async function reject(env: TrialEnv, username: string): Promise<Response> {
    return (await rejectTrial(env, username)) ? new Response(null, { status: 204 }) : failure(404, NO_TRIAL);
}

/** Accepts the user's trial: its proposal becomes the preferences and its scores the live ones. */
export async function accept(env: TrialEnv, actor: UserActor): Promise<Response> {
    try {
        await acceptTrial(orm(env.DB), actor);
        return new Response(null, { status: 204 });
    } catch (error) {
        if (error instanceof Refused) {
            return failure(error.status, error.message);
        }
        throw error;
    }
}
