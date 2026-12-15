import {
    ADD_SOURCE_BODY,
    SOURCE_APPLE_BODY,
    SOURCE_CADENCE_BODY,
    SOURCE_FEED_URL_BODY,
    SOURCE_INACTIVE_BODY,
    SOURCE_KIND_BODY,
    SOURCE_NAME_BODY,
    SOURCE_STANCE_BODY,
    type Settings,
    type SettingsChanges,
    WHY_BODY,
} from '@news/shared';
import type * as valibot from 'valibot';
import { type Orm, orm } from '../db';
import { parsedBody } from '../http/body';
import { failure, json } from '../http/responses';
import { userAgent } from '../pipeline/http';
import { type Actor, Refused, readChanges } from '../settings/changes';
import { readSettings } from '../settings/read';
import {
    addSource,
    renameSource,
    setApplePodcastsId,
    setCadence,
    setFeedUrl,
    setKind,
    setStance,
    turnOffSource,
    turnOnSource,
} from '../settings/sources';

type SettingsEnv = Pick<Env, 'DB' | 'SITE_ORIGIN'>;

/** Everything the reader has set. */
export async function settings(env: SettingsEnv): Promise<Response> {
    return json((await readSettings(orm(env.DB))) satisfies Settings);
}

/** The record of changes to the settings, latest first: the hundred before `before`, or the latest hundred without it. */
export async function settingsChanges(env: SettingsEnv, before: string | undefined): Promise<Response> {
    if (before !== undefined && !/^[1-9]\d{0,14}$/v.test(before)) {
        return failure(400, 'before is not a place in the list');
    }
    const cursor = before === undefined ? null : Number(before);
    return json((await readChanges(orm(env.DB), cursor)) satisfies SettingsChanges);
}

/** What an operation is given: the database, who is acting, the row's id when the path has one, and the site's name to others. */
interface Call<Body> {
    database: Orm;
    actor: Actor;
    id: number;
    body: Body;
    agent: string;
}

/** One operation as a route: its method and path, and what answers a request to it. */
interface Route {
    method: 'POST' | 'PUT' | 'DELETE';
    path: string;
    handle: (request: Request, env: SettingsEnv, actor: Actor, id: string | undefined) => Promise<Response>;
}

/**
 * A route that parses its body as `shape`, does `operate` and answers what it answers. A body that is not `shape` is a
 * 400, an id that is not one is a 404, and what the operation refuses is answered with the status it gave.
 */
function route<Shape extends valibot.GenericSchema>(
    method: Route['method'],
    path: string,
    shape: Shape,
    operate: (call: Call<valibot.InferOutput<Shape>>) => Promise<unknown>,
    status = 200,
): Route {
    return {
        method,
        path,
        handle: async (request, env, actor, id = '0') => {
            if (!/^\d{1,15}$/v.test(id)) {
                return failure(404, 'Not Found');
            }
            const body = await parsedBody(request, shape);
            if ('response' in body) {
                return body.response;
            }
            try {
                const answer = await operate({
                    database: orm(env.DB),
                    actor,
                    id: Number(id),
                    body: body.output,
                    agent: userAgent(env.SITE_ORIGIN),
                });
                return json(answer, status);
            } catch (error) {
                if (error instanceof Refused) {
                    return failure(error.status, error.message);
                }
                throw error;
            }
        },
    };
}

/** The operations on a source, each under `API.settingsSources`. Each answers the source as it now is. */
export function sourceRoutes(): Route[] {
    return [
        route(
            'POST',
            '',
            ADD_SOURCE_BODY,
            async ({ database, actor, body, agent }) => addSource(database, actor, body, agent),
            201,
        ),
        route('PUT', '/:id/name', SOURCE_NAME_BODY, async ({ database, actor, id, body }) =>
            renameSource(database, actor, id, body.name, body.why),
        ),
        route('PUT', '/:id/feed-url', SOURCE_FEED_URL_BODY, async ({ database, actor, id, body, agent }) =>
            setFeedUrl(database, actor, id, body.feedUrl, agent, body.why),
        ),
        route('PUT', '/:id/kind', SOURCE_KIND_BODY, async ({ database, actor, id, body }) =>
            setKind(database, actor, id, body.kind, body.why),
        ),
        route('PUT', '/:id/cadence', SOURCE_CADENCE_BODY, async ({ database, actor, id, body }) =>
            setCadence(database, actor, id, body.cadence, body.why),
        ),
        route('PUT', '/:id/apple-podcasts-id', SOURCE_APPLE_BODY, async ({ database, actor, id, body }) =>
            setApplePodcastsId(database, actor, id, body.applePodcastsId, body.why),
        ),
        route('DELETE', '/:id/apple-podcasts-id', WHY_BODY, async ({ database, actor, id, body }) =>
            setApplePodcastsId(database, actor, id, null, body.why),
        ),
        route('PUT', '/:id/inactive', SOURCE_INACTIVE_BODY, async ({ database, actor, id, body }) =>
            turnOffSource(database, actor, id, body.reason),
        ),
        route('DELETE', '/:id/inactive', WHY_BODY, async ({ database, actor, id, body }) =>
            turnOnSource(database, actor, id, body.why),
        ),
        route('PUT', '/:id/stance', SOURCE_STANCE_BODY, async ({ database, actor, id, body }) =>
            setStance(database, actor, id, body.stance, body.stanceNote ?? null, body.why),
        ),
        route('DELETE', '/:id/stance', WHY_BODY, async ({ database, actor, id, body }) =>
            setStance(database, actor, id, 'normal', null, body.why),
        ),
    ];
}
