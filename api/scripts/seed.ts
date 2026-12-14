import * as valibot from 'valibot';
import { FEEDS_FILE, PREFERENCES_FILE, seedStatements } from '../src/seed/preferences.ts';
import { execute, readJson, target } from './d1.ts';

// Loads the sources and the reader's preferences from private/, which git ignores, into the database. Run it again
// after editing either file: sources are matched by name, the preference rows are replaced, and a new preferences
// version is recorded.
//
// Usage, from api/: node scripts/seed.ts --local | --remote

const where = target();
const feeds = valibot.parse(FEEDS_FILE, readJson('private/feeds.json'));
const preferences = valibot.parse(PREFERENCES_FILE, readJson('private/preferences.json'));
execute(seedStatements(feeds, preferences), where);
