import { describe, expect, it } from 'vitest';
import { type Scored, layOut } from '../../src/page/layout';

/** A scored article, with whatever a test says differs. */
function scored(fields: Partial<Scored> & { id: string }): Scored {
    const { id } = fields;
    return {
        tab: 'read',
        link: `https://example.com/${id}`,
        title: id,
        summary: '',
        why: '',
        source: `Source of ${id}`,
        publishedOn: '2026-12-01',
        image: null,
        icon: null,
        score: 80,
        topic: `Topic of ${id}`,
        storyId: null,
        ...fields,
    };
}

function ids(items: readonly { id: string }[]): string[] {
    return items.map((item) => item.id);
}

describe(layOut, () => {
    it('keeps what scored 50 or more, best first', () => {
        const page = layOut([
            scored({ id: 'low', score: 49 }),
            scored({ id: 'edge', score: 50 }),
            scored({ id: 'high', score: 90 }),
        ]);

        expect(ids(page)).toStrictEqual(['high', 'edge']);
    });

    it('moves an item down 5 points for each of the last six in its tab on its topic', () => {
        const page = layOut([
            scored({ id: 'a1', score: 90, topic: 'A' }),
            scored({ id: 'a2', score: 88, topic: 'A' }),
            scored({ id: 'b1', score: 84, topic: 'B' }),
        ]);

        // a2 is worth 83 once a1 is placed, so b1 goes first.
        expect(ids(page)).toStrictEqual(['a1', 'b1', 'a2']);
    });

    it('moves an item down 4 points for each of the last four in its tab from its source', () => {
        const page = layOut([
            scored({ id: 'a1', score: 90, source: 'A' }),
            scored({ id: 'a2', score: 88, source: 'A' }),
            scored({ id: 'b1', score: 85, source: 'B' }),
        ]);

        expect(ids(page)).toStrictEqual(['a1', 'b1', 'a2']);
    });

    it('counts only its own tab when keeping a mix', () => {
        const page = layOut([
            scored({ id: 'video', score: 90, topic: 'A', tab: 'watch' }),
            scored({ id: 'article', score: 88, topic: 'A' }),
            scored({ id: 'other', score: 84, topic: 'B' }),
        ]);

        expect(ids(page)).toStrictEqual(['video', 'article', 'other']);
    });

    it('forgets a topic once six other items in the tab have gone by', () => {
        const others = Array.from({ length: 6 }, (_unused, index) =>
            scored({ id: `other-${String(index)}`, score: 80 }),
        );
        const page = layOut([
            scored({ id: 'a1', score: 90, topic: 'A' }),
            ...others,
            scored({ id: 'a2', score: 79, topic: 'A' }),
            scored({ id: 'last', score: 78 }),
        ]);

        expect(ids(page).slice(-2)).toStrictEqual(['a2', 'last']);
    });

    it('shows a story once per tab, led by its best version there, with the others in its Also line', () => {
        const page = layOut([
            scored({ id: 'best', score: 90, storyId: 1, source: 'Paper' }),
            scored({ id: 'second', score: 80, storyId: 1, source: 'Magazine' }),
            scored({ id: 'video', score: 70, storyId: 1, source: 'Channel', tab: 'watch' }),
        ]);
        const [best, video] = page;

        expect(ids(page)).toStrictEqual(['best', 'video']);
        expect(best?.also).toStrictEqual([
            { source: 'Magazine', link: 'https://example.com/second', tab: 'read' },
            { source: 'Channel', link: 'https://example.com/video', tab: 'watch' },
        ]);
        expect(best?.ids).toStrictEqual(['best', 'second', 'video']);
        expect(video?.ids).toStrictEqual(['best', 'second', 'video']);
    });

    it('treats a story with one version good enough to show as an item on its own', () => {
        const page = layOut([scored({ id: 'kept', storyId: 1 }), scored({ id: 'low', score: 30, storyId: 1 })]);

        expect(page).toMatchObject([{ id: 'kept', ids: ['kept'], also: [] }]);
    });
});
