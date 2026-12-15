import { SETTINGS, type Settings } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../db';
import { changesAfter } from '../settings/changes';
import { readSettings } from '../settings/read';

// The sources and preferences are the one part of the database nothing can rebuild, and D1 keeps its history only 30
// days. So each run copies them to the BACKUP bucket as one file, what `GET /api/settings` answers, where they are kept
// for good and load back with `npm run db:restore`. Only a change is written, so history/ holds one entry per day on
// which something changed, not one per day. The record of who changed what is kept with it: each entry holds the
// changes recorded since the entry before.
//
//   latest/settings.json           what the rows are now
//   history/<time>/settings.json   each state they have been in, from its first run
//   history/<time>/changes.json    the changes recorded since the entry before, the earliest first
//
// Until December 2026 a backup was two files in the formats of the seed that restore replaced, feeds.json and
// preferences.json. Those entries stay under history/, and the seed that reads them is in the repository's history.

const FILE = 'settings.json';
const CHANGES_FILE = 'changes.json';
/** The latest copy in the old formats, which the first backup in the new one takes away; history/ keeps it. */
const OLD_LATEST = ['latest/feeds.json', 'latest/preferences.json'];

/** A file's text as the example file is written. */
function fileText(value: unknown): string {
    return `${JSON.stringify(value, null, 4)}\n`;
}

/** What the backup did: the time of the history entry it wrote, or null when nothing had changed or nothing is set. */
export interface BackupOutcome {
    settingsBackedUp: string | null;
}

/**
 * Copies the sources and preferences to the BACKUP bucket if they differ from the latest copy there, with the changes
 * recorded since the last entry. The latest copy says which change it is up to, as `lastChange` in its metadata.
 */
export async function backUpSettings(env: Pick<Env, 'DB' | 'BACKUP'>, now: Date): Promise<BackupOutcome> {
    const database = orm(env.DB);
    // Parsed, so a backup that restore would refuse fails the run instead of being kept.
    const settings: Settings = valibot.parse(SETTINGS, await readSettings(database));
    if (Object.values(settings).every((rows) => rows.length === 0)) {
        return { settingsBackedUp: null };
    }
    const text = fileText(settings);
    const latest = await env.BACKUP.get(`latest/${FILE}`);
    const backedUpTo = Number(latest?.customMetadata?.['lastChange'] ?? 0);
    const changes = await changesAfter(database, backedUpTo);
    if ((await latest?.text()) === text && changes.length === 0) {
        return { settingsBackedUp: null };
    }
    const time = now.toISOString();
    const httpMetadata = { contentType: 'application/json' };
    // History first, so a failure between the two leaves latest/ behind and the next run writes the entry again.
    await env.BACKUP.put(`history/${time}/${FILE}`, text, { httpMetadata });
    if (changes.length > 0) {
        await env.BACKUP.put(`history/${time}/${CHANGES_FILE}`, fileText(changes), { httpMetadata });
    }
    const lastChange = String(changes.at(-1)?.id ?? backedUpTo);
    await env.BACKUP.put(`latest/${FILE}`, text, { httpMetadata, customMetadata: { lastChange } });
    await env.BACKUP.delete(OLD_LATEST);
    return { settingsBackedUp: time };
}
