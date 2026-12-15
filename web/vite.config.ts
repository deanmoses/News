import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';
import { LOCAL_WORKER, VITE_PORT } from '@news/api/scripts/local.ts';
import { compilerOptions } from './svelte-options.ts';

export default defineConfig({
    plugins: [sveltekit({ compilerOptions, adapter: adapter({ fallback: 'index.html' }) })],
    // The reader's browsers are current ones, so nothing is lowered for older ones.
    build: { target: 'esnext' },
    // `vite dev` serves the app with hot reloading, and passes the Worker's own routes through to this checkout's, which
    // `npm run dev --workspace api` serves. The Worker accepts a login or a write only from the port it was told of, so
    // a port in use is an error.
    server: {
        port: VITE_PORT,
        strictPort: true,
        proxy: { '/api/': { target: LOCAL_WORKER, changeOrigin: true } },
    },
    test: {
        include: ['src/**/*.test.ts'],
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
