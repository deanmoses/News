import { MARK_BODY, type Page, UNMARK_BODY } from '@news/shared';
import { orm } from '../db';
import { parsedBody } from '../http/body';
import { failure, json } from '../http/responses';
import { mark, readIcon, readPage, unmark } from '../page/read';
import { readHealth } from '../pipeline/runs';

type PageEnv = Pick<Env, 'DB'>;

export async function page(env: PageEnv): Promise<Response> {
    const database = orm(env.DB);
    const [read, run] = await Promise.all([readPage(database), readHealth(database, new Date())]);
    return json({ ...read, run } satisfies Page);
}

export async function markItems(request: Request, env: PageEnv): Promise<Response> {
    const body = await parsedBody(request, MARK_BODY);
    if ('response' in body) {
        return body.response;
    }
    await mark(orm(env.DB), body.output.ids, body.output.state);
    return new Response(null, { status: 204 });
}

export async function unmarkItems(request: Request, env: PageEnv): Promise<Response> {
    const body = await parsedBody(request, UNMARK_BODY);
    if ('response' in body) {
        return body.response;
    }
    await unmark(orm(env.DB), body.output.ids);
    return new Response(null, { status: 204 });
}

/** A site's icon. It changes rarely and is the reader's browser's alone to keep, so it is kept for a week. */
export async function icon(env: PageEnv, host: string): Promise<Response> {
    const found = await readIcon(orm(env.DB), host);
    if (found === null) {
        return failure(404, 'Not Found');
    }
    return new Response(found.bytes, {
        headers: { 'content-type': found.type, 'cache-control': 'private, max-age=604800' },
    });
}
