import type { People, Person, WhatWeRead } from '@news/shared';
import { orm } from '../db';
import { failure, json } from '../http/responses';
import { AlreadyRunning, startRun } from '../pipeline/runs';
import { hasUnscoredReads } from '../pipeline/scoring';
import { readPeople, setFollowingPerson } from '../reading-view/people';
import { readWhatWeRead } from '../reading-view/what-we-read';
import { Refused } from '../settings/changes';

type PeopleEnv = Pick<Env, 'DB' | 'PIPELINE'>;

/** Everyone else who reads here, with whom the user follows and who follows them. */
export async function people(env: PeopleEnv, username: string): Promise<Response> {
    return json({ people: await readPeople(orm(env.DB), username) } satisfies People);
}

/**
 * Starts a run for the user when someone they follow has read what has to be scored before they can be shown it, so that
 * it comes in minutes and not the next day. Following stands whether or not one could be started: a run that is going,
 * or the daily one, brings the rest.
 */
async function bringIn(env: PeopleEnv, username: string): Promise<void> {
    if (!(await hasUnscoredReads(orm(env.DB), username, new Date()))) {
        return;
    }
    try {
        await startRun(env, username, { startedBy: 'user' });
    } catch (error) {
        if (!(error instanceof AlreadyRunning)) {
            console.error({ event: 'follow_start_failed', username, error: String(error) });
        }
    }
}

/** Has the user follow the one called `name`, or stop, and answers that one as they now stand. */
export async function followPerson(
    env: PeopleEnv,
    username: string,
    name: string,
    following: boolean,
): Promise<Response> {
    try {
        const person = await setFollowingPerson(orm(env.DB), username, name, following);
        if (following) {
            await bringIn(env, username);
        }
        return json(person satisfies Person);
    } catch (error) {
        if (error instanceof Refused) {
            return failure(error.status, error.message);
        }
        throw error;
    }
}

/** What everyone here has read, the user included, and who read it: the part that starts at `from`, or the first. */
export async function whatWeRead(env: Pick<Env, 'DB'>, username: string, from = '0'): Promise<Response> {
    if (!/^\d{1,9}$/v.test(from)) {
        return failure(400, 'from is not a place in the list');
    }
    return json((await readWhatWeRead(orm(env.DB), username, Number(from))) satisfies WhatWeRead);
}
