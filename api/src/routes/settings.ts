import {
    ABOUT_BODY,
    ADD_EXAMPLE_BODY,
    ADD_EXCLUSION_BODY,
    ADD_INTEREST_BODY,
    ADD_SOURCE_BODY,
    API,
    EDIT_EXAMPLE_BODY,
    EDIT_EXCLUSION_BODY,
    EDIT_INTEREST_BODY,
    ORDER_BODY,
    SOURCE_APPLE_BODY,
    SOURCE_CADENCE_BODY,
    SOURCE_INACTIVE_BODY,
    SOURCE_KIND_BODY,
    SOURCE_NAME_BODY,
    SOURCE_STANCE_BODY,
    STYLE_RULE_BODY,
    type Settings,
    type SettingsChanges,
    WHY_BODY,
} from '@news/shared';
import type * as valibot from 'valibot';
import { type Orm, orm } from '../db';
import { parsedBody } from '../http/body';
import { failure, json } from '../http/responses';
import { userAgent } from '../pipeline/http';
import { setAbout } from '../settings/about';
import { type ReaderActor, Refused, readChanges } from '../settings/changes';
import {
    EXAMPLES,
    EXCLUSIONS,
    INTERESTS,
    STYLE_RULES,
    addRow,
    editRow,
    exampleOf,
    removeRow,
    reorderRows,
} from '../settings/lists';
import { readSettings } from '../settings/read';
import {
    addSource,
    renameSource,
    setApplePodcastsId,
    setCadence,
    setKind,
    setStance,
    turnOffSource,
    turnOnSource,
} from '../settings/sources';

type SettingsEnv = Pick<Env, 'DB' | 'SITE_ORIGIN'>;

/** Everything the reader has set. */
export async function settings(env: SettingsEnv, reader: string): Promise<Response> {
    return json((await readSettings(orm(env.DB), reader)) satisfies Settings);
}

/**
 * The reader's record of changes to the settings, latest first: the hundred before `before`, or the latest hundred without it.
 */
export async function settingsChanges(env: SettingsEnv, reader: string, before: string | undefined): Promise<Response> {
    if (before !== undefined && !/^[1-9]\d{0,14}$/v.test(before)) {
        return failure(400, 'before is not a place in the list');
    }
    const cursor = before === undefined ? null : Number(before);
    return json((await readChanges(orm(env.DB), reader, cursor)) satisfies SettingsChanges);
}

/**
 * What an operation is given: the database, who is acting, the row's id when the path has one, and the site's name to
 * others.
 */
interface Call<Body> {
    database: Orm;
    actor: ReaderActor;
    id: number;
    body: Body;
    agent: string;
}

/** One operation as a route: its method and path, and what answers a request to it. */
interface Route {
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    handle: (request: Request, env: SettingsEnv, actor: ReaderActor, id: string | undefined) => Promise<Response>;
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
        route(
            'POST',
            sources,
            ADD_SOURCE_BODY,
            async ({ database, actor, body, agent }) => addSource(database, actor, body, agent),
            201,
        ),
        route('PUT', `${sources}/:id/name`, SOURCE_NAME_BODY, async ({ database, actor, id, body }) =>
            renameSource(database, actor, id, body.name, body.why),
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
        route('DELETE', `${sources}/:id/inactive`, WHY_BODY, async ({ database, actor, id, body }) =>
            turnOnSource(database, actor, id, body.why),
        ),
        route('PUT', `${sources}/:id/stance`, SOURCE_STANCE_BODY, async ({ database, actor, id, body }) =>
            setStance(database, actor, id, body.stance, body.stanceNote ?? null, body.why),
        ),
        route('DELETE', `${sources}/:id/stance`, WHY_BODY, async ({ database, actor, id, body }) =>
            setStance(database, actor, id, 'normal', null, body.why),
        ),
    ];
}

/** The operations on the text about the reader. Each answers the text as it now is. */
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
    const interests = API.settingsInterests;
    const exclusions = API.settingsExclusions;
    const styleRules = API.settingsStyleRules;
    const examples = API.settingsExamples;
    return [
        route(
            'POST',
            interests,
            ADD_INTEREST_BODY,
            async ({ database, actor, body: { why, endsOn = null, itemCap = null, note = null, ...fields } }) =>
                addRow(INTERESTS, database, actor, { ...fields, endsOn, itemCap, note }, why),
            201,
        ),
        route(
            'PATCH',
            `${interests}/:id`,
            EDIT_INTEREST_BODY,
            async ({ database, actor, id, body: { why, ...fields } }) =>
                editRow(INTERESTS, database, actor, id, fields, why),
        ),
        route('DELETE', `${interests}/:id`, WHY_BODY, async ({ database, actor, id, body }) =>
            removeRow(INTERESTS, database, actor, id, body.why),
        ),
        route('PUT', `${interests}/order`, ORDER_BODY, async ({ database, actor, body }) =>
            reorderRows(INTERESTS, database, actor, body.ids, body.why),
        ),

        route(
            'POST',
            exclusions,
            ADD_EXCLUSION_BODY,
            async ({ database, actor, body: { why, ...fields } }) => addRow(EXCLUSIONS, database, actor, fields, why),
            201,
        ),
        route(
            'PATCH',
            `${exclusions}/:id`,
            EDIT_EXCLUSION_BODY,
            async ({ database, actor, id, body: { why, ...fields } }) =>
                editRow(EXCLUSIONS, database, actor, id, fields, why),
        ),
        route('DELETE', `${exclusions}/:id`, WHY_BODY, async ({ database, actor, id, body }) =>
            removeRow(EXCLUSIONS, database, actor, id, body.why),
        ),
        route('PUT', `${exclusions}/order`, ORDER_BODY, async ({ database, actor, body }) =>
            reorderRows(EXCLUSIONS, database, actor, body.ids, body.why),
        ),

        route(
            'POST',
            styleRules,
            STYLE_RULE_BODY,
            async ({ database, actor, body }) => addRow(STYLE_RULES, database, actor, { body: body.body }, body.why),
            201,
        ),
        route('PATCH', `${styleRules}/:id`, STYLE_RULE_BODY, async ({ database, actor, id, body }) =>
            editRow(STYLE_RULES, database, actor, id, { body: body.body }, body.why),
        ),
        route('DELETE', `${styleRules}/:id`, WHY_BODY, async ({ database, actor, id, body }) =>
            removeRow(STYLE_RULES, database, actor, id, body.why),
        ),
        route('PUT', `${styleRules}/order`, ORDER_BODY, async ({ database, actor, body }) =>
            reorderRows(STYLE_RULES, database, actor, body.ids, body.why),
        ),

        route(
            'POST',
            examples,
            ADD_EXAMPLE_BODY,
            async ({ database, actor, body: { why, verdict, note = null, ...given } }) =>
                addRow(EXAMPLES, database, actor, { ...(await exampleOf(database, given)), verdict, note }, why),
            201,
        ),
        route(
            'PATCH',
            `${examples}/:id`,
            EDIT_EXAMPLE_BODY,
            async ({ database, actor, id, body: { why, ...fields } }) =>
                editRow(EXAMPLES, database, actor, id, fields, why),
        ),
        route('DELETE', `${examples}/:id`, WHY_BODY, async ({ database, actor, id, body }) =>
            removeRow(EXAMPLES, database, actor, id, body.why),
        ),
        route('PUT', `${examples}/order`, ORDER_BODY, async ({ database, actor, body }) =>
            reorderRows(EXAMPLES, database, actor, body.ids, body.why),
        ),
    ];
}

/** Every operation that changes a setting, as a route. */
export function settingsRoutes(): Route[] {
    return [...sourceRoutes(), ...aboutRoutes(), ...preferenceRoutes()];
}
