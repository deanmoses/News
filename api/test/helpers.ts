import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { orm, schema } from '../src/db';
import worker from '../src/index';
import { userCookie } from './session';

export const ORIGIN = 'http://localhost:8787';

// What a request to the Worker can carry, typed as a request arriving at the edge, the only kind its handler accepts.
type Init = RequestInit<IncomingRequestCfProperties>;

/**
 * Sends a request to the Worker under test, as a browser on the local dev origin would, and waits for the work it left
 * running with waitUntil().
 */
export async function call(path: string, init: Init = {}, bindings: Partial<Env> = {}): Promise<Response> {
    const request = new Request<unknown, IncomingRequestCfProperties>(new URL(path, ORIGIN), init);
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, { ...env, ...bindings }, ctx);
    await waitOnExecutionContext(ctx);
    return response;
}

/** Makes `username` a user if the test has not. */
export async function addUser(username = 'ada'): Promise<void> {
    await orm(env.DB).insert(schema.user).values({ username }).onConflictDoNothing();
}

/** What a test says of one user's side of a feed: that they follow it, unless it says otherwise. */
export type Said = Omit<schema.NewFollow, 'username' | 'active'> & { active?: boolean };

/** Has `username` follow or turn down sources that are there, without going through an operation. */
export async function addFollows(username: string, ...said: Said[]): Promise<void> {
    await addUser(username);
    await orm(env.DB)
        .insert(schema.follow)
        .values(said.map((own) => ({ username, active: true, ...own })));
}

/** Sends a request with the session of the user `username`, making them a user first if the test has not. */
export async function callAsUser(
    path: string,
    init: Init = {},
    username = 'ada',
    bindings: Partial<Env> = {},
): Promise<Response> {
    await addUser(username);
    const headers = new Headers(init.headers);
    headers.set('cookie', await userCookie(username));
    return call(path, { ...init, headers }, bindings);
}
