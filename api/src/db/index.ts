import { type DrizzleD1Database, drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';

/** Drizzle over the schema, with the D1 client it wraps for the statements Drizzle cannot send. */
export type Orm = DrizzleD1Database<typeof schema> & { $client: D1Database };

/** Drizzle over D1. */
export function orm(d1: D1Database): Orm {
    return drizzle(d1, { schema });
}

export { isAmong, rowsOf } from './lists';
export * as schema from './schema';
