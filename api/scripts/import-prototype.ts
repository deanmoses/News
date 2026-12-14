import * as valibot from 'valibot';
import { PROTOTYPE_FILES, importStatements } from '../src/seed/prototype.ts';
import { execute, readJson, target } from './d1.ts';

// Loads what the Python prototype collected and scored into the database, once, after scripts/seed.ts. Safe to run
// again: rows already there are left alone.
//
// Usage, from api/: node scripts/import-prototype.ts --local | --remote

/** The model prototype/score.py scored with. */
const MODEL = 'claude-haiku-5-5';

const where = target();
const files = valibot.parse(PROTOTYPE_FILES, {
    items: readJson('prototype/items.json'),
    scores: readJson('prototype/auto_scores.json'),
    groups: readJson('prototype/groups.json'),
    icons: readJson('prototype/icons.json'),
});
execute(importStatements(files, MODEL), where);
