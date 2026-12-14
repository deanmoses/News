import * as valibot from 'valibot';
import { type FeedItem, fetchFeed, itemId, parseFeed, userAgent } from '../src/pipeline/feed.ts';
import { FEEDS_FILE } from '../src/seed/preferences.ts';
import { readJson } from './d1.ts';

// Fetches every feed in private/feeds.json and compares what the parser makes of each with what the Python prototype
// collected (prototype/items.json), item by item. Run the prototype's fetch first for a fair comparison: an item
// published between the two runs shows as new here, and may push an older one out of a feed's newest twelve. Writes
// nothing. The output names sources and items, so it is for the terminal only.
//
// Usage, from api/: node scripts/compare-feeds.ts [--list]
//   --list  also print each item that differs, field by field.

const flags = process.argv.slice(2);
if (flags.some((flag) => flag !== '--list')) {
    throw new Error('Usage: node scripts/compare-feeds.ts [--list]');
}
/** Feeds asked at once. */
const CONCURRENCY = 12;

const ITEMS = valibot.array(
    valibot.object({
        id: valibot.string(),
        source: valibot.string(),
        title: valibot.string(),
        link: valibot.string(),
        summary: valibot.string(),
        date: valibot.string(),
        image: valibot.optional(valibot.nullable(valibot.string())),
        /** Set once the prototype had asked the article page for an image, so the image may not be the feed's. */
        og_tried: valibot.optional(valibot.boolean()),
    }),
);

const list = flags.includes('--list');

const feeds = valibot.parse(FEEDS_FILE, readJson('private/feeds.json'));
const prototype = new Map(valibot.parse(ITEMS, readJson('prototype/items.json')).map((item) => [item.id, item]));
const agent = userAgent('https://news.deanmoses.com');
const now = new Date();

interface Pulled {
    name: string;
    items: (FeedItem & { id: string })[];
    failure: string | null;
}

async function pull(feed: (typeof feeds)[number]): Promise<Pulled> {
    try {
        const items = parseFeed(await fetchFeed(feed.url, agent), now);
        return {
            name: feed.name,
            items: await Promise.all(items.map(async (item) => ({ ...item, id: await itemId(item.link) }))),
            failure: null,
        };
    } catch (error) {
        return { name: feed.name, items: [], failure: error instanceof Error ? error.message : String(error) };
    }
}

const pulled: Pulled[] = [];
for (let start = 0; start < feeds.length; start += CONCURRENCY) {
    pulled.push(...(await Promise.all(feeds.slice(start, start + CONCURRENCY).map(pull))));
}

const seen = new Set<string>();
const differing = { title: 0, summary: 0, date: 0, image: 0 };
let [same, fresh] = [0, 0];
for (const { name, items, failure } of pulled) {
    if (failure !== null) {
        console.log(`FAILED ${name}: ${failure}`);
    } else if (items.length === 0) {
        console.log(`EMPTY  ${name}`);
    }
    for (const item of items) {
        if (seen.has(item.id)) {
            continue;
        }
        seen.add(item.id);
        const theirs = prototype.get(item.id);
        if (theirs === undefined) {
            fresh++;
            if (list) {
                console.log(`NEW    ${name}: ${item.publishedOn} ${item.title.slice(0, 70)}`);
            }
            continue;
        }
        const fields: [keyof typeof differing, string, string][] = [
            ['title', item.title, theirs.title],
            ['summary', item.summary, theirs.summary],
            ['date', item.publishedOn, theirs.date],
        ];
        // Once the prototype had asked the article page, its image is no longer what the feed gave.
        if (theirs.og_tried !== true) {
            fields.push(['image', item.imageUrl ?? '', theirs.image ?? '']);
        }
        const differences = fields.filter(([, mine, other]) => mine !== other);
        if (differences.length === 0) {
            same++;
        }
        for (const [field, mine, other] of differences) {
            differing[field]++;
            if (list) {
                console.log(`DIFFER ${name}: ${field}\n   here:  ${mine.slice(-110)}\n   there: ${other.slice(-110)}`);
            }
        }
    }
}

const failedNames = new Set(pulled.filter(({ failure }) => failure !== null).map(({ name }) => name));
const missing = [...prototype.values()].filter((item) => !seen.has(item.id));
const missingFromWorking = missing.filter((item) => !failedNames.has(item.source));
if (list) {
    for (const item of missingFromWorking) {
        console.log(`GONE   ${item.source}: ${item.date} ${item.title.slice(0, 70)}`);
    }
}

console.log(`\n${String(feeds.length)} feeds, ${String(failedNames.size)} failed`);
console.log(`${String(seen.size)} items here, ${String(prototype.size)} in the prototype`);
console.log(`  identical: ${String(same)}`);
console.log(
    `  differing: title ${String(differing.title)}, summary ${String(differing.summary)}, ` +
        `date ${String(differing.date)}, image ${String(differing.image)}`,
);
console.log(`  only here: ${String(fresh)}`);
console.log(
    `  only in the prototype: ${String(missing.length)}, of which ${String(missingFromWorking.length)} from feeds that answered`,
);
