import path from 'node:path';
import { unstable_readConfig } from 'wrangler';
import { LOCAL_WORKER } from './local.ts';

// Starts the daily run on the local database, as the cron trigger does in production. Needs the dev server running.
// It says only that the run has started: the dev server's output and the status page say how it went.
//
// The local Worker hands its handler an empty cron expression unless given one, and a scheduled run's row has to hold
// the expression that fired it. So this sends the one in wrangler.jsonc, the only place the schedule is written.
//
// Usage: node scripts/pipeline.ts

const { triggers } = unstable_readConfig({ config: path.resolve(import.meta.dirname, '../wrangler.jsonc') });
const cron = triggers.crons?.[0];
if (cron === undefined) {
    throw new Error('api/wrangler.jsonc has no cron trigger');
}

const url = new URL('/cdn-cgi/local/scheduled', LOCAL_WORKER);
url.searchParams.set('cron', cron);
const response = await fetch(url);
const body = await response.text();
if (!response.ok) {
    throw new Error(`The local Worker answered ${response.status}: ${body}`);
}
console.log(body);
