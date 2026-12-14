import * as valibot from 'valibot';
import { beforeEach, describe, expect, it } from 'vitest';
import { seedStatements } from '../../src/seed/preferences';
import { PROTOTYPE_FILES, type PrototypeFiles, importStatements } from '../../src/seed/prototype';
import { rows, run } from './run';

const MODEL = 'claude-haiku-5-5';

const FILES: PrototypeFiles = valibot.parse(PROTOTYPE_FILES, {
    items: [
        {
            id: 'aaaaaaaaaa',
            source: 'Example Magazine',
            title: "A telescope's first images",
            link: 'https://example.com/telescope',
            summary: 'What the first pictures show.',
            date: '2026-12-01',
            image: 'https://example.com/telescope.jpg',
            kind: 'read',
            group: 'science',
        },
        {
            id: 'bbbbbbbbbb',
            source: 'Example Channel',
            title: 'The telescope images, explained',
            link: 'https://video.example/watch?v=1',
            summary: '',
            date: '2026-12-03',
            image: '',
            og_tried: true,
        },
        {
            id: 'cccccccccc',
            source: 'Example Magazine',
            title: 'Weekly round-up',
            link: 'https://example.com/roundup',
            summary: 'Ten links.',
            date: '2026-12-05',
            image: null,
        },
    ],
    scores: {
        aaaaaaaaaa: {
            id: 'aaaaaaaaaa',
            score: 88,
            category: 'keep',
            topic: 'Science',
            reason: 'First images and what they show.',
        },
        bbbbbbbbbb: {
            id: 'bbbbbbbbbb',
            score: 71,
            category: 'keep',
            topic: 'Science',
            reason: 'A walk through the images.',
        },
        cccccccccc: {
            id: 'cccccccccc',
            score: 20,
            category: 'Round-up or anthology',
            topic: 'Other',
            reason: 'Round-up or anthology',
        },
        dddddddddd: { id: 'dddddddddd', score: 60, category: 'keep', topic: 'Other', reason: 'An item since dropped.' },
    },
    groups: [
        { story: "A telescope's first images", ids: ['aaaaaaaaaa', 'bbbbbbbbbb', 'dddddddddd'] },
        { story: 'A story with one item left', ids: ['cccccccccc', 'dddddddddd'] },
    ],
    icons: { 'example.com': 'data:image/png;base64,AAAA', 'video.example': null, 'odd.example': '' },
});

describe('importing the prototype', () => {
    beforeEach(async () => {
        await run(
            seedStatements(
                [
                    { name: 'Example Magazine', url: 'https://example.com/feed', kind: 'read', cadence: 'weekly' },
                    { name: 'Example Channel', url: 'https://video.example/feed', kind: 'watch', cadence: 'weekly' },
                ],
                { note: 'First', sourceStances: [], interests: [], exclusions: [], styleRules: [], examples: [] },
            ),
        );
    });

    it('loads each item under its source', async () => {
        await run(importStatements(FILES, MODEL));

        await expect(
            rows(
                'SELECT id, source_id, title, summary, published_on, image_url, image_looked_up FROM item ORDER BY id',
            ),
        ).resolves.toStrictEqual([
            {
                id: 'aaaaaaaaaa',
                source_id: 1,
                title: "A telescope's first images",
                summary: 'What the first pictures show.',
                published_on: '2026-12-01',
                image_url: 'https://example.com/telescope.jpg',
                image_looked_up: 0,
            },
            {
                id: 'bbbbbbbbbb',
                source_id: 2,
                title: 'The telescope images, explained',
                summary: '',
                published_on: '2026-12-03',
                image_url: null,
                image_looked_up: 1,
            },
            {
                id: 'cccccccccc',
                source_id: 1,
                title: 'Weekly round-up',
                summary: 'Ten links.',
                published_on: '2026-12-05',
                image_url: null,
                image_looked_up: 0,
            },
        ]);
    });

    it('loads the scores of the items it has, against the seeded preferences', async () => {
        await run(importStatements(FILES, MODEL));

        await expect(
            rows('SELECT item_id, score, category, model, preferences_version_id FROM score ORDER BY item_id'),
        ).resolves.toStrictEqual([
            { item_id: 'aaaaaaaaaa', score: 88, category: 'keep', model: MODEL, preferences_version_id: 1 },
            { item_id: 'bbbbbbbbbb', score: 71, category: 'keep', model: MODEL, preferences_version_id: 1 },
            {
                item_id: 'cccccccccc',
                score: 20,
                category: 'Round-up or anthology',
                model: MODEL,
                preferences_version_id: 1,
            },
        ]);
    });

    it('loads a story only where two of its items are there', async () => {
        await run(importStatements(FILES, MODEL));

        await expect(
            rows('SELECT label, item_id FROM story JOIN story_item ON story_id = story.id ORDER BY item_id'),
        ).resolves.toStrictEqual([
            { label: "A telescope's first images", item_id: 'aaaaaaaaaa' },
            { label: "A telescope's first images", item_id: 'bbbbbbbbbb' },
        ]);
        await expect(rows('SELECT label FROM story')).resolves.toHaveLength(1);
    });

    it('loads the icons, with none where the site had none', async () => {
        await run(importStatements(FILES, MODEL));

        await expect(rows('SELECT host, data_url FROM site_icon ORDER BY host')).resolves.toStrictEqual([
            { host: 'example.com', data_url: 'data:image/png;base64,AAAA' },
            { host: 'odd.example', data_url: null },
            { host: 'video.example', data_url: null },
        ]);
    });

    it('changes nothing when run again', async () => {
        await run(importStatements(FILES, MODEL));
        await run(["UPDATE score SET score = 99 WHERE item_id = 'aaaaaaaaaa'"]);

        await run(importStatements(FILES, MODEL));

        await expect(rows('SELECT count(*) AS n FROM item')).resolves.toStrictEqual([{ n: 3 }]);
        await expect(rows('SELECT count(*) AS n FROM story')).resolves.toStrictEqual([{ n: 1 }]);
        await expect(rows('SELECT count(*) AS n FROM story_item')).resolves.toStrictEqual([{ n: 2 }]);
        await expect(rows("SELECT score FROM score WHERE item_id = 'aaaaaaaaaa'")).resolves.toStrictEqual([
            { score: 99 },
        ]);
    });

    it('fails on an item whose source was never seeded', async () => {
        const files = { ...FILES, items: FILES.items.map((item) => ({ ...item, source: 'Nobody' })) };

        await expect(run(importStatements(files, MODEL))).rejects.toThrow('NOT NULL');
    });
});
