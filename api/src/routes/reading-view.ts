import { type Closed, type Found, ITEM_STATE, MARK_BODY, type ReadingView, UNMARK_BODY } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../db';
import { parsedBody } from '../http/body';
import { failure, json } from '../http/responses';
import { parsedCursor, readClosed } from '../reading-view/closed';
import { parsedQuery, search } from '../reading-view/search';
import { mark, readIcon, buildReadingView, unmark } from '../reading-view/read';
import { readHealth } from '../pipeline/runs';

type ReadingViewEnv = Pick<Env, 'DB'>;

export async function readingView(env: ReadingViewEnv, reader: string): Promise<Response> {
    const database = orm(env.DB);
    const [read, run] = await Promise.all([buildReadingView(database, reader), readHealth(database, new Date())]);
    return json({ ...read, run } satisfies ReadingView);
}

/**
 * What the reader read, or would not, as `state` says, latest first: the hundred closed before `before`, or the latest
 * hundred without it.
 */
export async function closed(
    env: ReadingViewEnv,
    reader: string,
    state: string | undefined,
    before: string | undefined,
): Promise<Response> {
    const which = valibot.safeParse(ITEM_STATE, state);
    if (!which.success) {
        return failure(400, 'state is read or skipped');
    }
    const cursor = before === undefined ? null : parsedCursor(before);
    if (cursor === undefined) {
        return failure(400, 'before is not a place in the list');
    }
    return json((await readClosed(orm(env.DB), reader, which.output, cursor)) satisfies Closed);
}

/** Every scored item that holds each word of `query`, in the reading view's sections, a hundred of each at most. */
export async function searchItems(env: ReadingViewEnv, reader: string, query = ''): Promise<Response> {
    const words = parsedQuery(query);
    if (words === undefined) {
        return failure(400, 'q needs two to a hundred characters');
    }
    return json((await search(orm(env.DB), reader, words, new Date())) satisfies Found);
}

export async function markItems(request: Request, env: ReadingViewEnv, reader: string): Promise<Response> {
    const body = await parsedBody(request, MARK_BODY);
    if ('response' in body) {
        return body.response;
    }
    await mark(orm(env.DB), reader, body.output.ids, body.output.state);
    return new Response(null, { status: 204 });
}

export async function unmarkItems(request: Request, env: ReadingViewEnv, reader: string): Promise<Response> {
    const body = await parsedBody(request, UNMARK_BODY);
    if ('response' in body) {
        return body.response;
    }
    await unmark(orm(env.DB), reader, body.output.ids);
    return new Response(null, { status: 204 });
}

/** A site's icon. It changes rarely and is the reader's browser's alone to keep, so it is kept for a week. */
export async function icon(env: ReadingViewEnv, host: string): Promise<Response> {
    const found = await readIcon(orm(env.DB), host);
    if (found === null) {
        return failure(404, 'Not Found');
    }
    return new Response(found.bytes, {
        headers: { 'content-type': found.type, 'cache-control': 'private, max-age=604800' },
    });
}
