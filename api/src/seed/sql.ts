// SQL as text, for the scripts that load a database through `wrangler d1 execute --file`, which takes no parameters.
// The Worker itself never builds SQL this way; it goes through Drizzle.

/** A value a statement can carry. `raw` is SQL written by this code, never text from a file. */
export type SqlValue = string | number | boolean | null | { raw: string };

/** SQLite's clock in the format the timestamp columns hold, as schema.ts writes it. */
export const NOW_SQL = { raw: `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')` };

/** `value` as a SQL literal. */
export function literal(value: SqlValue): string {
    if (value === null) {
        return 'NULL';
    }
    if (typeof value === 'object') {
        return value.raw;
    }
    if (typeof value === 'boolean') {
        return value ? '1' : '0';
    }
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new TypeError(`Not a number SQL can hold: ${String(value)}`);
        }
        return String(value);
    }
    return `'${value.replaceAll("'", "''")}'`;
}

/** An insert of one row, with `ending` after the values for a conflict clause. */
export function insert(table: string, row: Record<string, SqlValue>, ending = ''): string {
    const columns = Object.keys(row);
    const values = Object.values(row).map((value) => literal(value));
    return `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${values.join(', ')})${ending ? ` ${ending}` : ''}`;
}
