import type { D1Migration } from 'cloudflare:test';

declare global {
    namespace Cloudflare {
        interface Env {
            /** What makes the database each test starts from (test/final-schema.ts). */
            TEST_SCHEMA: string[];
            TEST_MIGRATIONS: D1Migration[];
        }
    }
}
