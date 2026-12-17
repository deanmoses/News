import { reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach } from 'vitest';
import { holdWorkflows } from './workflows';

// Every test starts from a new, empty database, so none can pass or fail because of what another left behind. reset()
// drops D1's tables along with its rows, so they are made again after it. Data a test needs goes in beforeEach, since
// this runs after any beforeAll and would erase what it wrote.
beforeEach(async () => {
    holdWorkflows();
    await reset();
    await env.DB.batch(env.TEST_SCHEMA.map((statement) => env.DB.prepare(statement)));
});
