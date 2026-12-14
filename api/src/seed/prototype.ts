import * as valibot from 'valibot';
import { insert, literal } from './sql.ts';

// A one-time load of what the Python prototype had collected and scored, so the real version starts with that backlog
// instead of paying to fetch and score it again. The files are the prototype's own outputs in prototype/, which git
// ignores. Every statement leaves an existing row alone, so running it twice changes nothing.

const HTTP_URL = valibot.pipe(valibot.string(), valibot.regex(/^https?:\/\/./v));

/** `prototype/items.json`. */
const ITEMS_FILE = valibot.array(
    valibot.object({
        id: valibot.pipe(valibot.string(), valibot.regex(/^[0-9a-f]{10}$/v)),
        source: valibot.string(),
        title: valibot.pipe(valibot.string(), valibot.trim(), valibot.nonEmpty()),
        link: HTTP_URL,
        summary: valibot.string(),
        date: valibot.pipe(valibot.string(), valibot.isoDate()),
        /** Empty or missing when the feed had none. */
        image: valibot.optional(valibot.nullable(valibot.string())),
        /** Set once the article page had been asked for an image. */
        og_tried: valibot.optional(valibot.boolean()),
    }),
);

/** `prototype/auto_scores.json`, keyed by item id. */
const SCORES_FILE = valibot.record(
    valibot.string(),
    valibot.object({
        score: valibot.pipe(valibot.number(), valibot.integer(), valibot.minValue(0), valibot.maxValue(100)),
        category: valibot.string(),
        topic: valibot.string(),
        reason: valibot.string(),
    }),
);

/** `prototype/groups.json`. */
const GROUPS_FILE = valibot.array(valibot.object({ story: valibot.string(), ids: valibot.array(valibot.string()) }));

/** `prototype/icons.json`: a data URL per host, or nothing where the site had no icon. */
const ICONS_FILE = valibot.record(valibot.string(), valibot.nullable(valibot.string()));

/** The prototype's four output files, as read from disk. */
export const PROTOTYPE_FILES = valibot.object({
    items: ITEMS_FILE,
    scores: SCORES_FILE,
    groups: GROUPS_FILE,
    icons: ICONS_FILE,
});
export type PrototypeFiles = valibot.InferOutput<typeof PROTOTYPE_FILES>;

/**
 * The statements that load the prototype's items, scores, stories and icons, in the order to run them. The sources and
 * a preferences version must already be there, from the seed: an item names its source, and each score is recorded
 * against the newest preferences version, which is the one the prototype's preferences were loaded as.
 *
 * @param model - The model that produced the scores, as the API names it.
 */
export function importStatements({ items, scores, groups, icons }: PrototypeFiles, model: string): string[] {
    const known = new Set(items.map((item) => item.id));
    const scored = Object.entries(scores).filter(([id]) => known.has(id));

    return [
        ...Object.entries(icons).map(([host, dataUrl]) =>
            insert(
                'site_icon',
                { host, data_url: dataUrl?.startsWith('data:image/') === true ? dataUrl : null },
                'ON CONFLICT DO NOTHING',
            ),
        ),
        ...items.map((item) =>
            insert(
                'item',
                {
                    id: item.id,
                    // The prototype kept only the source's name, so an item of a name several feeds share goes under the first.
                    source_id: { raw: `(SELECT min(id) FROM source WHERE name = ${literal(item.source)})` },
                    title: item.title,
                    link: item.link,
                    summary: item.summary,
                    published_on: item.date,
                    image_url: valibot.is(HTTP_URL, item.image) ? item.image : null,
                    image_looked_up: item.og_tried ?? false,
                },
                'ON CONFLICT DO NOTHING',
            ),
        ),
        ...scored.map(([id, row]) =>
            insert(
                'score',
                {
                    item_id: id,
                    score: row.score,
                    category: row.category,
                    topic: row.topic,
                    reason: row.reason,
                    model,
                    preferences_version_id: { raw: '(SELECT max(id) FROM preferences_version)' },
                },
                'ON CONFLICT DO NOTHING',
            ),
        ),
        ...groups.flatMap(({ story, ids }) =>
            storyStatements(
                story,
                ids.filter((id) => known.has(id)),
            ),
        ),
    ];
}

/** A story and its items, unless a story of that label is already there. */
function storyStatements(label: string, ids: string[]): string[] {
    if (ids.length < 2) {
        return [];
    }
    const story = `(SELECT id FROM story WHERE label = ${literal(label)})`;
    return [
        `INSERT INTO story (label) SELECT ${literal(label)} WHERE NOT EXISTS ${story}`,
        ...ids.map((id) => insert('story_item', { item_id: id, story_id: { raw: story } }, 'ON CONFLICT DO NOTHING')),
    ];
}
