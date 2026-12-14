import { defineConfig } from 'drizzle-kit';

// Drizzle-kit only writes migrations; `wrangler d1 migrations apply` runs them and records which have been applied.
export default defineConfig({
    dialect: 'sqlite',
    schema: './src/db/schema.ts',
    out: './migrations',
    migrations: { prefix: 'timestamp' },
});
