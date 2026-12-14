import { FAILURE } from '@news/shared';
import * as valibot from 'valibot';

/** POSTs to the Worker, with a JSON body when there is one. */
export async function post(path: string, body?: unknown): Promise<Response> {
    return fetch(path, {
        method: 'POST',
        ...(body === undefined
            ? { headers: { accept: 'application/json' } }
            : {
                  headers: { accept: 'application/json', 'content-type': 'application/json' },
                  body: JSON.stringify(body),
              }),
    });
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

/** The JSON of a request that worked; throws the server's message for one that did not. */
export async function okJson(response: Response): Promise<unknown> {
    if (!response.ok) throw new Error(await serverMessage(response));
    return response.json();
}

/** An error as text to show the reader. */
export function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
