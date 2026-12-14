import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    // Tests run inside workerd against local bindings built from wrangler.jsonc. They call the Worker directly, so the
    // asset router in front of it is not part of what they see.
    plugins: [
        cloudflareTest({
            wrangler: { configPath: './wrangler.jsonc' },
            // Never reach the Cloudflare account from a test.
            remoteBindings: false,
        }),
    ],
    test: {
        include: ['test/**/*.test.ts'],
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
