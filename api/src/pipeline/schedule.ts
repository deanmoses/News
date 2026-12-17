import { desc, isNull, or, sql } from 'drizzle-orm';
import { type Orm, schema } from '../db';
import type { Row } from './going';

// When the daily run is due. Nothing else says: api/wrangler.jsonc has the schedule, and each firing hands the Worker its
// cron expression, which is kept on the run's row. A second schedule, every hour, does what is left over.

/** How late the daily run may start before it counts as missed. */
const LATE_MS = 10 * 60 * 1000;

/**
 * When the schedule `cron` last came due, at or before `now`. Null for an expression that is not one time each day, as
 * the hourly run's is not.
 */
export function lastDue(cron: string, now: Date): Date | null {
    const fields = /^(?<minute>\d{1,2}) (?<hour>\d{1,2}) \* \* \*$/v.exec(cron.trim())?.groups;
    if (fields === undefined) {
        return null;
    }
    const due = new Date(now);
    due.setUTCHours(Number(fields['hour']), Number(fields['minute']), 0, 0);
    if (due.getTime() > now.getTime()) {
        due.setUTCDate(due.getUTCDate() - 1);
    }
    return due;
}

/** A run's row is of the daily run, or of a run that it started for a user. In GLOB, `[*]` is the star itself. */
const isDaily = sql`${schema.run.cron} GLOB '[0-9]* [0-9]* [*] [*] [*]'`;

/** A run for everyone whose row this is asked of is a whole one: the daily one, or one started by hand, which has no schedule. */
export const isWhole = or(isDaily, isNull(schema.run.cron));

/** The query for the latest run that the daily schedule fired: one row, or none before the first. */
export function latestDaily(database: Orm) {
    const { run } = schema;
    return database.select().from(run).where(isDaily).orderBy(desc(run.id)).limit(1);
}

/**
 * When the daily run was last due, and whether it was missed: none has started since, for everyone or for a user whose
 * latest run is `own`, and it is late enough to say so. The schedule is the one that `scheduled`, the latest daily run,
 * was fired by, so before the first of those none was ever due.
 */
export function scheduleOf(
    scheduled: Row | undefined,
    own: Row | undefined,
    now: Date,
): { cron: string | null; due: Date | null; missed: Date | null } {
    const cron = scheduled?.cron ?? null;
    const due = lastDue(cron ?? '', now);
    if (due === null || now.getTime() - due.getTime() <= LATE_MS) {
        return { cron, due, missed: null };
    }
    const isStarted = [scheduled, own].some((row) => row !== undefined && Date.parse(row.createdAt) >= due.getTime());
    return { cron, due, missed: isStarted ? null : due };
}

/** scheduleOf() for one whose latest run is `latest`, the latest daily run being read here. */
export async function lastScheduled(
    database: Orm,
    latest: Row | undefined,
    now: Date,
): Promise<{ cron: string | null; due: Date | null; missed: Date | null }> {
    const [scheduled] = await latestDaily(database);
    return scheduleOf(scheduled, latest, now);
}
