import type { Failure } from '@news/shared';

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return Response.json(body, { status, headers });
}

/** A failed request, with the one body shape the web app reads a message from. */
export function failure(status: number, errorMessage: string): Response {
    return json({ errorMessage } satisfies Failure, status);
}
