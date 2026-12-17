import {
    type AllSources,
    ABOUT_BODY,
    ADD_DISLIKE_BODY,
    ADD_LIKE_BODY,
    ADD_SOURCE_BODY,
    ADD_SOURCES_BODY,
    API,
    EDIT_DISLIKE_BODY,
    EDIT_LIKE_BODY,
    FIND_SOURCES_BODY,
    type FoundSources,
    ORDER_BODY,
    SOURCE_APPLE_BODY,
    SOURCE_CADENCE_BODY,
    SOURCE_DESCRIPTION_BODY,
    SOURCE_FOLLOWING_BODY,
    SOURCE_INACTIVE_BODY,
    SOURCE_KIND_BODY,
    SOURCE_NAME_BODY,
    SOURCE_PRIORITY_BODY,
    SOURCE_PRIORITY_BY_TITLE_BODY,
    type Settings,
    type SettingsChanges,
    WHY_BODY,
} from '@news/shared';
import type * as valibot from 'valibot';
import { type Orm, orm } from '../db';
import { parsedBody } from '../http/body';
import { failure, json } from '../http/responses';
import { userAgent } from '../pipeline/http';
import { bringIn } from '../pipeline/runs';
import { setAbout } from '../settings/about';
import { readAllSources, setFollowingAll } from '../settings/all-sources';
import { type UserActor, Refused, readChanges } from '../settings/changes';
import { findSources } from '../settings/find-sources';
import { DISLIKES, LIKES, addRow, editRow, removeRow, reorderRows } from '../settings/lists';
import { readSettings } from '../settings/read';
import {
    addSource,
    addSources,
    describeSource,
    renameSource,
    setApplePodcastsId,
    setCadence,
    setKind,
    setPriority,
    setPriorityByTitle,
    turnOffSource,
    turnOnSource,
} from '../settings/sources';

type SettingsEnv = Pick<Env, 'DB' | 'PIPELINE' | 'SITE_ORIGIN'>;

/** Everything the user has set. */
export async function settings(env: SettingsEnv, username: string): Promise<Response> {
    return json((await readSettings(orm(env.DB), username)) satisfies Settings);
}

/** Every source that anyone follows, with who does. */
export async function allSources(env: SettingsEnv, username: string): Promise<Response> {
    return json({ sources: await readAllSources(orm(env.DB), username) } satisfies AllSources);
}

/**
 * The user's record of changes to the settings, latest first: the hundred before `before`, or the latest hundred without it.
 */
export async function settingsChanges(
    env: SettingsEnv,
    username: string,
    before: string | undefined,
): Promise<Response> {
    if (before !== undefined && !/^[1-9]\d{0,14}$/v.test(before)) {
        return failure(400, 'before is not a place in the list');
    }
    const cursor = before === undefined ? null : Number(before);
    return json((await readChanges(orm(env.DB), username, cursor)) satisfies SettingsChanges);
}

/**
 * What an operation is given: the database, who is acting, the row's id when the path has one, the site's name to
 * others, and what starting a run needs.
 */
interface Call<Body> {
    database: Orm;
    actor: UserActor;
    id: number;
    body: Body;
    agent: string;
    env: SettingsEnv;
}

/** One operation as a route: its method and path, and what answers a request to it. */
interface Route {
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    handle: (request: Request, env: SettingsEnv, actor: UserActor, id: string | undefined) => Promise<Response>;
}

/**
 * A route that parses its body as `shape`, does `operate` and answers what it answers, or 204 when that is nothing. A
 * body that is not `shape` is a 400, an id that is not one is a 404, and what the operation refuses is answered with
 * the status it gave.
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
                    env,
                });
                return answer === undefined ? new Response(null, { status: 204 }) : json(answer, status);
            } catch (error) {
                if (error instanceof Refused) {
                    return failure(error.status, error.message);
                }
                throw error;
            }
        },
    };
}

/** The operations on a source. Each answers the source as it now is. */
function sourceRoutes(): Route[] {
    const sources = API.settingsSources;
    return [
        // It changes nothing, but a POST keeps what was pasted, which may be private, out of the logs.
        route(
            'POST',
            API.findSources,
            FIND_SOURCES_BODY,
            async ({ database, actor, body, agent }) =>
                ({
                    found: await findSources(database, actor.username, body.url, agent),
                }) satisfies FoundSources,
        ),
        route(
            'POST',
            sources,
            ADD_SOURCE_BODY,
            async ({ database, actor, body, agent, env }) => {
                const added = await addSource(database, actor, body, agent);
                if (added.active) {
                    await bringIn(env, actor.username);
                }
                return added;
            },
            201,
        ),
        // What an import of a file follows, after findSources() for each of its feeds.
        route('POST', `${sources}/import`, ADD_SOURCES_BODY, async ({ database, actor, body, env }) => {
            const answer = await addSources(database, actor, body.sources);
            await bringIn(env, actor.username);
            return { sources: answer };
        }),
        // The button on the sources page.
        route('PUT', `${sources}/following`, SOURCE_FOLLOWING_BODY, async ({ database, actor, body, env }) => {
            const answer = await setFollowingAll(database, actor, body, true);
            await bringIn(env, actor.username);
            return answer;
        }),
        route('DELETE', `${sources}/following`, SOURCE_FOLLOWING_BODY, async ({ database, actor, body }) =>
            setFollowingAll(database, actor, body, false),
        ),
        route(
            'PUT',
            `${sources}/priority`,
            SOURCE_PRIORITY_BY_TITLE_BODY,
            async ({ database, actor, body: { priority, ...source } }) =>
                setPriorityByTitle(database, actor, source, priority),
        ),
        route('PUT', `${sources}/description`, SOURCE_DESCRIPTION_BODY, async ({ database, actor, body }) =>
            describeSource(database, actor, body),
        ),
        route('PUT', `${sources}/:id/name`, SOURCE_NAME_BODY, async ({ database, actor, id, body }) =>
            renameSource(database, actor, id, body, body.why),
        ),
        route('PUT', `${sources}/:id/kind`, SOURCE_KIND_BODY, async ({ database, actor, id, body }) =>
            setKind(database, actor, id, body.kind, body.why),
        ),
        route('PUT', `${sources}/:id/cadence`, SOURCE_CADENCE_BODY, async ({ database, actor, id, body }) =>
            setCadence(database, actor, id, body.cadence, body.why),
        ),
        route('PUT', `${sources}/:id/apple-podcasts-id`, SOURCE_APPLE_BODY, async ({ database, actor, id, body }) =>
            setApplePodcastsId(database, actor, id, body.applePodcastsId, body.why),
        ),
        route('DELETE', `${sources}/:id/apple-podcasts-id`, WHY_BODY, async ({ database, actor, id, body }) =>
            setApplePodcastsId(database, actor, id, null, body.why),
        ),
        route('PUT', `${sources}/:id/inactive`, SOURCE_INACTIVE_BODY, async ({ database, actor, id, body }) =>
            turnOffSource(database, actor, id, body.reason),
        ),
        route('DELETE', `${sources}/:id/inactive`, WHY_BODY, async ({ database, actor, id, body, env }) => {
            const turnedOn = await turnOnSource(database, actor, id, body.why);
            await bringIn(env, actor.username);
            return turnedOn;
        }),
        route('PUT', `${sources}/:id/priority`, SOURCE_PRIORITY_BODY, async ({ database, actor, id, body }) =>
            setPriority(database, actor, id, body.priority, body.why),
        ),
        route('DELETE', `${sources}/:id/priority`, WHY_BODY, async ({ database, actor, id, body }) =>
            setPriority(database, actor, id, 'normal', body.why),
        ),
    ];
}

/** The operations on the text about the user. Each answers the text as it now is. */
function aboutRoutes(): Route[] {
    return [
        route('PUT', API.settingsAbout, ABOUT_BODY, async ({ database, actor, body }) =>
            setAbout(database, actor, body.about, body.why),
        ),
        route('DELETE', API.settingsAbout, WHY_BODY, async ({ database, actor, body }) =>
            setAbout(database, actor, null, body.why),
        ),
    ];
}

/**
 * The operations on the lists of preferences: the same four for each list. Adding and editing answer the row, a new
 * order answers the list, and removing answers nothing.
 */
function preferenceRoutes(): Route[] {
    const likes = API.settingsLikes;
    const dislikes = API.settingsDislikes;
    return [
        route(
            'POST',
            likes,
            ADD_LIKE_BODY,
            async ({ database, actor, body: { why, ...fields } }) => addRow(LIKES, database, actor, fields, why),
            201,
        ),
        route('PATCH', `${likes}/:id`, EDIT_LIKE_BODY, async ({ database, actor, id, body: { why, ...fields } }) =>
            editRow(LIKES, database, actor, id, fields, why),
        ),
        route('DELETE', `${likes}/:id`, WHY_BODY, async ({ database, actor, id, body }) => {
            await removeRow(LIKES, database, actor, id, body.why);
        }),
        route('PUT', `${likes}/order`, ORDER_BODY, async ({ database, actor, body }) =>
            reorderRows(LIKES, database, actor, body.ids, body.why),
        ),

        route(
            'POST',
            dislikes,
            ADD_DISLIKE_BODY,
            async ({ database, actor, body: { why, ...fields } }) => addRow(DISLIKES, database, actor, fields, why),
            201,
        ),
        route(
            'PATCH',
            `${dislikes}/:id`,
            EDIT_DISLIKE_BODY,
            async ({ database, actor, id, body: { why, ...fields } }) =>
                editRow(DISLIKES, database, actor, id, fields, why),
        ),
        route('DELETE', `${dislikes}/:id`, WHY_BODY, async ({ database, actor, id, body }) => {
            await removeRow(DISLIKES, database, actor, id, body.why);
        }),
        route('PUT', `${dislikes}/order`, ORDER_BODY, async ({ database, actor, body }) =>
            reorderRows(DISLIKES, database, actor, body.ids, body.why),
        ),
    ];
}

/** Every operation that changes a setting, as a route. */
export function settingsRoutes(): Route[] {
    return [...sourceRoutes(), ...aboutRoutes(), ...preferenceRoutes()];
}
