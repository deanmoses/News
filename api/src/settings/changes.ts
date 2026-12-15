import type { SettingsChanges } from '@news/shared';
import { desc, lt } from 'drizzle-orm';
import { type Orm, schema } from '../db';

/** How many changes one request answers. */
const CHANGES_PAGE = 100;

function parsed(json: string | null): unknown {
    return json === null ? null : JSON.parse(json);
}

/** The record of changes to the settings, the latest first: a hundred, from the one before `before` when it is given. */
export async function readChanges(database: Orm, before: number | null): Promise<SettingsChanges> {
    const { settingsChange } = schema;
    const rows = await database
        .select()
        .from(settingsChange)
        .where(before === null ? undefined : lt(settingsChange.id, before))
        .orderBy(desc(settingsChange.id))
        .limit(CHANGES_PAGE + 1)
        .all();
    const changes = rows.slice(0, CHANGES_PAGE).map((row) => ({
        id: row.id,
        at: row.createdAt,
        reader: row.username,
        via: row.via,
        tokenName: row.tokenName,
        operation: row.operation,
        subject: row.subject,
        subjectId: row.subjectId,
        before: parsed(row.before),
        after: parsed(row.after),
        why: row.why,
    }));
    return { changes, next: rows.length > CHANGES_PAGE ? (changes.at(-1)?.id ?? null) : null };
}
