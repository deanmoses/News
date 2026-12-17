import { type AnyColumn, type SQL, sql } from 'drizzle-orm';

// How a statement is given a list: as one value, however long it is, since D1 takes a hundred in a statement. Drizzle's own inArray()
// makes a value of each, and works until the day there are too many, so lint refuses it.

/** `list` as a table, each of its members the `value` of a row. One that is an object is JSON: `value ->> 'id'`. */
export function rowsOf(list: readonly unknown[]): SQL {
    return sql`json_each(${JSON.stringify(list)})`;
}

/** Whether `column` is one of `list`, which nothing is when that is empty. */
export function isAmong(column: AnyColumn, list: readonly (string | number)[]): SQL {
    return sql`${column} IN (SELECT value FROM ${rowsOf(list)})`;
}
