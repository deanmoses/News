import { FAILURE } from '@news/shared';
import * as valibot from 'valibot';

// How the app talks to the Worker: JSON both ways, and the server's own words for what went wrong.

const ACCEPT = { accept: 'application/json' };

/**
 * GETs what `schema` describes. Null when nobody is logged in, which is the caller's to act on; any other failure
 * throws the server's message.
 *
 * @param asked - The request, when it has been made already.
 */
export async function getJson<TSchema extends valibot.GenericSchema>(
    url: string,
    schema: TSchema,
    asked: Promise<Response> = fetch(url, { headers: ACCEPT }),
): Promise<valibot.InferOutput<TSchema> | null> {
    const response = await asked;
    if (response.status === 401) return null;
    return valibot.parse(schema, await okJson(response));
}

/** Sends a request that changes something, with a JSON body when there is one. */
export async function send(
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
): Promise<Response> {
    return fetch(path, {
        method,
        ...(body === undefined
            ? { headers: ACCEPT }
            : { headers: { ...ACCEPT, 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
}

/** POSTs to the Worker, with a JSON body when there is one. */
export async function post(path: string, body?: unknown): Promise<Response> {
    return send('POST', path, body);
}

/** The server's own account of a failed request when it sent one, else the status text. */
export async function serverMessage(response: Response): Promise<string> {
    let body: unknown;
    try {
        body = await response.json();
    } catch {
        body = {};
    }
    const failure = valibot.safeParse(FAILURE, body);
    return failure.success && failure.output.errorMessage !== '' ? failure.output.errorMessage : response.statusText;
}

/** Throws the server's message for a request that did not work. */
export async function ok(response: Response): Promise<void> {
    if (!response.ok) throw new Error(await serverMessage(response));
}

/** The JSON of a request that worked; throws the server's message for one that did not. */
export async function okJson(response: Response): Promise<unknown> {
    await ok(response);
    return response.json();
}

/** An error as text to show the user. */
export function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
