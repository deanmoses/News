import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { finalSchema } from './test/final-schema.ts';
import { TEST_VARS } from './test/vars.ts';

// The Worker's tests run inside workerd against local bindings built from wrangler.jsonc. They call the Worker directly,
// so the asset router in front of it is not part of what they see.
const workerd = cloudflareTest(async () => {
    const migrations = await readD1Migrations('./migrations');
    return {
        wrangler: { configPath: './wrangler.jsonc' },
        // Never reach the Cloudflare account from a test.
        remoteBindings: false,
        miniflare: {
            bindings: {
                // For test/setup.ts to make each test's database with.
                TEST_SCHEMA: finalSchema(migrations),
                TEST_MIGRATIONS: migrations,
                // In place of api/.dev.vars, so no test needs that file or sees what is in it.
                ...TEST_VARS,
            },
        },
    };
});

export default defineConfig({
    test: {
        // Three tiers, by what a test touches: unit/ only the code under test, db/ D1, integration/ the Worker's fetch.
        // Each project takes the settings below as well as its own.
        projects: [
            // In Node, which starts in a twentieth of the time. A test of what only workerd has belongs in another tier.
            { test: { name: 'unit', include: ['test/unit/**/*.test.ts'] } },
            {
                plugins: [workerd],
                test: {
                    name: 'worker',
                    include: ['test/{db,integration}/**/*.test.ts'],
                    globalSetup: ['./test/quiet.ts'],
                    setupFiles: ['./test/setup.ts'],
                },
            },
        ],
        setupFiles: ['./test/no-network.ts'],
        // Undoes vi.spyOn() after each test, so no test needs an afterEach hook for it.
        restoreMocks: true,
        // Undoes vi.stubGlobal() after each test in the same way.
        unstubGlobals: true,
        // A test that asserts nothing fails.
        expect: { requireAssertions: true },
        // Files and the tests in them run in a random order, so a test that passes only because of what ran before it
        // fails. Each run prints its seed; rerun a failure in the same order with --sequence.seed=<seed>.
        sequence: { shuffle: true },
    },
});
