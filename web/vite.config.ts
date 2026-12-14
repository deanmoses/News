import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';
import { compilerOptions } from './svelte-options.ts';

// The Worker, which `npm run dev --workspace api` serves with the app's build. `vite dev` serves the app itself, with
// hot reloading, and passes the Worker's own routes through to it: the list is `run_worker_first` in
// api/wrangler.jsonc.
const WORKER = 'http://localhost:8787';

export default defineConfig({
    plugins: [sveltekit({ compilerOptions, adapter: adapter({ fallback: 'index.html' }) })],
    // The reader's browsers are current ones, so nothing is lowered for older ones.
    build: { target: 'esnext' },
    server: { proxy: { '/api/': { target: WORKER, changeOrigin: true } } },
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
