import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import worker from '../src/index';
import { readerCookie } from './session';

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

/** Sends a request with the reader's session. */
export async function callAsReader(path: string, init: Init = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('cookie', await readerCookie());
    return call(path, { ...init, headers });
}
