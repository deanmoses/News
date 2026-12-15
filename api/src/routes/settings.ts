import type { Settings } from '@news/shared';
import { orm } from '../db';
import { json } from '../http/responses';
import { readSettings } from '../settings/read';

type SettingsEnv = Pick<Env, 'DB'>;

/** Everything the reader has set. */
export async function settings(env: SettingsEnv): Promise<Response> {
    return json((await readSettings(orm(env.DB))) satisfies Settings);
}
