import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defaultClientConditions } from 'vite';
import { defineConfig } from 'vitest/config';
import { LOCAL_WORKER, VITE_PORT } from '@news/api/scripts/local.ts';
import { compilerOptions } from './svelte-options.ts';

export default defineConfig({
    plugins: [
        sveltekit({
            compilerOptions,
            adapter: adapter({ fallback: 'index.html' }),
            // One file of code and one of styles for the whole app, which is small. Split up, it was fifty files asked for
            // in three rounds before anything showed.
            output: { bundleStrategy: 'single' },
        }),
    ],
    // The user's browsers are current ones, so nothing is lowered for older ones.
    build: { target: 'esnext' },
    // The page tests mount components, which Svelte's build for the browser can do and the one Node picks cannot.
    ...(process.env['VITEST'] === undefined ? {} : { resolve: { conditions: [...defaultClientConditions] } }),
    // `vite dev` serves the app with hot reloading, and passes the Worker's own routes through to this checkout's, which
    // `npm run dev --workspace api` serves. The Worker accepts a login or a write only from the port it was told of, so
    // a port in use is an error.
    server: {
        port: VITE_PORT,
        strictPort: true,
        proxy: { '/api/': { target: LOCAL_WORKER, changeOrigin: true } },
    },
    test: {
        projects: [
            { extends: true, test: { name: 'lib', include: ['src/lib/**/*.test.ts'] } },
            {
                extends: true,
                test: {
                    name: 'pages',
                    include: ['src/routes/**/*.test.ts'],
                    environment: 'happy-dom',
                    setupFiles: ['./src/testing/setup.ts'],
                },
            },
        ],
        // A click on a link goes nowhere: happy-dom would otherwise ask the network for the page it leads to.
        environmentOptions: { happyDOM: { settings: { navigation: { disableMainFrameNavigation: true } } } },
        // Undoes vi.spyOn() after each test, so no test needs an afterEach hook for it.
        restoreMocks: true,
        // Undoes vi.stubGlobal() after each test in the same way.
        unstubGlobals: true,
        // Files and the tests in them run in a random order, so a test that passes only because of what ran before it
        // fails. Each run prints its seed; rerun a failure in the same order with --sequence.seed=<seed>.
        sequence: { shuffle: true },
        // A test that asserts nothing fails.
        expect: { requireAssertions: true },
    },
});
