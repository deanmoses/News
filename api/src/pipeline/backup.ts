import { SETTINGS, type Settings } from '@news/shared';
import * as valibot from 'valibot';
import { orm } from '../db';
import { changesAfter } from '../settings/changes';
import { users } from '../settings/feeds';
import { readWholeSettings } from '../settings/read';
import { BACKUP, isUnset } from '../settings/restore';

// The sources and preferences are the one part of the database nothing can rebuild, and D1 keeps its history only 30
// days. So the daily run copies them to the BACKUP bucket, one file a user, as `GET /api/settings` answers them, where
// they are kept for good and load back with `npm run db:restore`. Every user's file holds every feed, so any one of
// them brings the feeds back, and a user who has set nothing has none. Only a change is written, so history/ holds one
// entry per day on which something changed, not one per day. The record of who changed what is kept with it: each entry
// holds the changes everyone made since the entry before.
//
//   latest/<user>/settings.json           what the user's settings are now
//   latest/changes.json                     the changes of the newest entry, and which change the backup is up to
//   history/<time>/<user>/settings.json   each state they have been in, from its first run
//   history/<time>/changes.json             the changes recorded since the entry before, the earliest first
//
// Until settings had users there was one settings.json, beside changes.json, and until December 2026 two files in the
// formats of the seed that restore replaced, feeds.json and preferences.json. Those entries stay under history/, and the
// seed that reads the older ones is in the repository's history.

const FILE = 'settings.json';
const CHANGES_FILE = 'changes.json';
/** The latest copy as it was before settings had users, which says which change the backup was up to. */
const SHARED_LATEST = `latest/${FILE}`;
/** The latest copies in the old layouts, which the first backup in the new one takes away; history/ keeps them. */
const OLD_LATEST = ['latest/feeds.json', 'latest/preferences.json', SHARED_LATEST];

/** A file's text as the example file is written. */
function fileText(value: unknown): string {
    return `${JSON.stringify(value, null, 4)}\n`;
}

/** What the backup did: the time of the history entry it wrote, or null when nothing had changed or nothing is set. */
export interface BackupOutcome {
    settingsBackedUp: string | null;
}

/**
 * The text of each user's file that differs from their latest copy. One who has set nothing has none, unless their latest
 * copy says otherwise: they have cleared what they had set.
 */
async function changedFiles(env: Pick<Env, 'DB' | 'BACKUP'>): Promise<{ username: string; text: string }[]> {
    const database = orm(env.DB);
    const files = await Promise.all(
        (await users(database)).map(async (username) => {
            // Parsed, so a backup that restore would refuse fails the run instead of being kept.
            const settings: Settings = valibot.parse(SETTINGS, await readWholeSettings(database, username));
            const text = fileText(settings);
            const object = await env.BACKUP.get(`latest/${username}/${FILE}`);
            const latest = object === null ? null : await object.text();
            const isBlank =
                isUnset(settings) && (latest === null || isUnset(valibot.parse(BACKUP, JSON.parse(latest))));
            return isBlank || latest === text ? [] : [{ username, text }];
        }),
    );
    return files.flat();
}

/** The change the backup is up to: `lastChange` in the metadata of the latest changes. */
async function backedUpTo(bucket: Env['BACKUP']): Promise<number> {
    const latest = (await bucket.head(`latest/${CHANGES_FILE}`)) ?? (await bucket.head(SHARED_LATEST));
    return Number(latest?.customMetadata?.['lastChange'] ?? 0);
}

/**
 * Copies each user's sources and preferences to the BACKUP bucket if they differ from the latest copy there, with the
 * changes recorded since the last entry.
 */
export async function backUpSettings(env: Pick<Env, 'DB' | 'BACKUP'>, now: Date): Promise<BackupOutcome> {
    const files = await changedFiles(env);
    const upTo = await backedUpTo(env.BACKUP);
    const changes = await changesAfter(orm(env.DB), upTo);
    if (files.length === 0 && changes.length === 0) {
        return { settingsBackedUp: null };
    }
    const time = now.toISOString();
    const httpMetadata = { contentType: 'application/json' };
    // History first, so a failure between the two leaves latest/ behind and the next run writes the entry again.
    for (const { username, text } of files) {
        await env.BACKUP.put(`history/${time}/${username}/${FILE}`, text, { httpMetadata });
    }
    const recorded = fileText(changes);
    if (changes.length > 0) {
        await env.BACKUP.put(`history/${time}/${CHANGES_FILE}`, recorded, { httpMetadata });
    }
    for (const { username, text } of files) {
        await env.BACKUP.put(`latest/${username}/${FILE}`, text, { httpMetadata });
    }
    const customMetadata = { lastChange: String(changes.at(-1)?.id ?? upTo) };
    await env.BACKUP.put(`latest/${CHANGES_FILE}`, recorded, { httpMetadata, customMetadata });
    await env.BACKUP.delete(OLD_LATEST);
    return { settingsBackedUp: time };
}
