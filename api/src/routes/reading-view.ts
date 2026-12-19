import {
    type Closed,
    type Found,
    ITEM_STATE,
    LOAD_TIME_BODY,
    MARK_BODY,
    OPEN_BODY,
    type ReadingView,
    SOURCE_KIND,
    UNMARK_BODY,
} from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../db';
import { parsedBody } from '../http/body';
import { failure, json } from '../http/responses';
import { parsedCursor, readClosed } from '../reading-view/closed';
import { parsedQuery, search } from '../reading-view/search';
import { readIcon } from '../reading-view/icons';
import { buildReadingView, mark, recordOpen, unmark } from '../reading-view/read';
import { readHealth } from '../pipeline/health';

type ReadingViewEnv = Pick<Env, 'DB'>;

export async function readingView(env: ReadingViewEnv, username: string): Promise<Response> {
    const database = orm(env.DB);
    const [read, run] = await Promise.all([
        buildReadingView(database, username),
        readHealth(database, username, new Date()),
    ]);
    return json({ ...read, run } satisfies ReadingView);
}

/** Writes to the log how long a user's browser took to show the reading view, but not whose it was. */
export async function loadTime(request: Request): Promise<Response> {
    const body = await parsedBody(request, LOAD_TIME_BODY);
    if ('response' in body) {
        return body.response;
    }
    console.log({ event: 'load_time', ...body.output });
    return new Response(null, { status: 204 });
}

/**
 * What the user read of one tab, or would not, as `state` says, latest first: the hundred closed before `before`, or the latest
 * hundred without it.
 */
export async function closed(
    env: ReadingViewEnv,
    username: string,
    state: string | undefined,
    tab: string | undefined,
    before: string | undefined,
): Promise<Response> {
    const which = valibot.safeParse(ITEM_STATE, state);
    if (!which.success) {
        return failure(400, 'state is read or skipped');
    }
    const where = valibot.safeParse(SOURCE_KIND, tab);
    if (!where.success) {
        return failure(400, 'tab is read, watch or listen');
    }
    const cursor = before === undefined ? null : parsedCursor(before);
    if (cursor === undefined) {
        return failure(400, 'before is not a place in the list');
    }
    return json((await readClosed(orm(env.DB), username, which.output, where.output, cursor)) satisfies Closed);
}

/** Every scored item that holds each word of `query`, in the reading view's sections, a hundred of each at most. */
export async function searchItems(env: ReadingViewEnv, username: string, query = ''): Promise<Response> {
    const words = parsedQuery(query);
    if (words === undefined) {
        return failure(400, 'q needs two to a hundred characters');
    }
    return json((await search(orm(env.DB), username, words, new Date())) satisfies Found);
}

export async function markItems(request: Request, env: ReadingViewEnv, username: string): Promise<Response> {
    const body = await parsedBody(request, MARK_BODY);
    if ('response' in body) {
        return body.response;
    }
    const { ids, state, isUndo, place = null } = body.output;
    await mark(orm(env.DB), username, ids, state, { isUndo, place });
    return new Response(null, { status: 204 });
}

/** Records that the user opened an item, which answers nothing and changes nothing they are shown. */
export async function openItem(request: Request, env: ReadingViewEnv, username: string): Promise<Response> {
    const body = await parsedBody(request, OPEN_BODY);
    if ('response' in body) {
        return body.response;
    }
    await recordOpen(orm(env.DB), username, body.output.link, body.output.place);
    return new Response(null, { status: 204 });
}

export async function unmarkItems(request: Request, env: ReadingViewEnv, username: string): Promise<Response> {
    const body = await parsedBody(request, UNMARK_BODY);
    if ('response' in body) {
        return body.response;
    }
    const { ids, as } = body.output;
    await unmark(orm(env.DB), username, ids, as === 'undo' ? null : as);
    return new Response(null, { status: 204 });
}

/** A site's icon. It changes rarely and is the user's browser's alone to keep, so it is kept for a week. */
export async function icon(env: ReadingViewEnv, host: string): Promise<Response> {
    const found = await readIcon(orm(env.DB), host);
    if (found === null) {
        return failure(404, 'Not Found');
    }
    return new Response(found.bytes, {
        headers: { 'content-type': found.type, 'cache-control': 'private, max-age=604800' },
    });
}
