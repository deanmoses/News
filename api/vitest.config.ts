import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { TEST_VARS } from './test/vars.ts';

export default defineConfig({
    // Tests run inside workerd against local bindings built from wrangler.jsonc, with the migrations in TEST_MIGRATIONS
    // for test/setup.ts to apply. They call the Worker directly, so the asset router in front of it is not part of what
    // they see.
    plugins: [
        cloudflareTest(async () => ({
            wrangler: { configPath: './wrangler.jsonc' },
            // Never reach the Cloudflare account from a test.
            remoteBindings: false,
            miniflare: {
                bindings: {
                    TEST_MIGRATIONS: await readD1Migrations('./migrations'),
                    // In place of api/.dev.vars, so no test needs that file or sees what is in it.
                    ...TEST_VARS,
                },
            },
        })),
    ],
    test: {
        // Three tiers, by what a test touches: unit/ only the code under test, db/ D1, integration/ the Worker's fetch.
        include: ['test/{unit,db,integration}/**/*.test.ts'],
        setupFiles: ['./test/setup.ts'],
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
