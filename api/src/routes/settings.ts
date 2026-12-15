import type { Settings, SettingsChanges } from '@news/shared';
import { orm } from '../db';
import { failure, json } from '../http/responses';
import { readChanges } from '../settings/changes';
import { readSettings } from '../settings/read';

type SettingsEnv = Pick<Env, 'DB'>;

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
