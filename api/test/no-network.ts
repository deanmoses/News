import { beforeEach, vi } from 'vitest';

// No test reaches the internet: a fetch the test has not stubbed fails, naming what it asked for.
beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const request = new Request(input);
        throw new Error(`Unstubbed fetch of ${request.method} ${request.url}; stub it in the test`);
    });
});
