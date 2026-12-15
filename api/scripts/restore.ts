import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SETTINGS } from '@news/shared';
import * as valibot from 'valibot';
import { restoreStatements } from '../src/settings/restore.ts';
import { literal } from '../src/seed/sql.ts';
import { execute, query } from './d1.ts';

// Makes a reader's sources and preferences match a settings backup: one the daily run wrote to the BACKUP bucket
// (docs/operations.md says how to fetch it), or api/settings.example.json for a checkout with nothing of its own. The
// app changes settings one at a time through /api/settings; this is only for putting a whole state back.
//
// Usage, from api/: node scripts/restore.ts --local | --remote <reader> <file>

const [where, reader, file, ...rest] = process.argv.slice(2);
if ((where !== '--local' && where !== '--remote') || reader === undefined || file === undefined || rest.length > 0) {
    throw new Error('Usage: node scripts/restore.ts --local | --remote <reader> <file>');
}
if (query(`SELECT username FROM user WHERE username = ${literal(reader)} AND removed_at IS NULL`, where).length === 0) {
    throw new Error(`There is no user called ${reader}; the invite command adds one`);
}
// npm runs a script from its package's folder; the file is named from where the command was typed.
const settings = valibot.parse(
    SETTINGS,
    JSON.parse(readFileSync(path.resolve(process.env['INIT_CWD'] ?? process.cwd(), file), 'utf8')),
);
execute(restoreStatements(reader, settings), where);
