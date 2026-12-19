import type { Day } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { seenSince } from '../../src/pipeline/cut';
import { type Scored, layOut } from '../../src/reading-view/layout';

const NOW = new Date('2026-12-14T12:00:00Z');

/** When an item seen `days` days before NOW was first seen. */
function daysAgo(days: number): string {
    return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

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
        publishedOn: '2026-12-01' as Day,
        image: null,
        icon: null,
        score: 80,
        topic: `Topic of ${id}`,
        cadence: 'weekly',
        seenAt: '2026-12-01T13:00:00.000Z',
        clusterId: null,
        category: 'keep',
        sharedBy: [],
        isGone: false,
        ...fields,
    };
}

function ids(items: readonly { id: string }[]): string[] {
    return items.map((item) => item.id);
}

describe(layOut, () => {
    it('keeps what scored 50 or more, best first', () => {
        const placed = layOut(
            [scored({ id: 'low', score: 49 }), scored({ id: 'edge', score: 50 }), scored({ id: 'high', score: 90 })],
            NOW,
        );

        expect(ids(placed)).toStrictEqual(['high', 'edge']);
    });

    it('moves an item down 5 points for each of the last six in its tab on its topic', () => {
        const placed = layOut(
            [
                scored({ id: 'a1', score: 90, topic: 'A' }),
                scored({ id: 'a2', score: 88, topic: 'A' }),
                scored({ id: 'b1', score: 84, topic: 'B' }),
            ],
            NOW,
        );

        // a2 is worth 83 once a1 is placed, so b1 goes first.
        expect(ids(placed)).toStrictEqual(['a1', 'b1', 'a2']);
    });

    it('moves an item down 4 points for each of the last four in its tab from its source', () => {
        const placed = layOut(
            [
                scored({ id: 'a1', score: 90, source: 'A' }),
                scored({ id: 'a2', score: 88, source: 'A' }),
                scored({ id: 'b1', score: 85, source: 'B' }),
            ],
            NOW,
        );

        expect(ids(placed)).toStrictEqual(['a1', 'b1', 'a2']);
    });

    it('counts only its own tab when keeping a mix', () => {
        const placed = layOut(
            [
                scored({ id: 'video', score: 90, topic: 'A', tab: 'watch' }),
                scored({ id: 'article', score: 88, topic: 'A' }),
                scored({ id: 'other', score: 84, topic: 'B' }),
            ],
            NOW,
        );

        expect(ids(placed)).toStrictEqual(['video', 'article', 'other']);
    });

    it('forgets a topic once six other items in the tab have gone by', () => {
        const others = Array.from({ length: 6 }, (_unused, index) =>
            scored({ id: `other-${String(index)}`, score: 80 }),
        );
        const placed = layOut(
            [
                scored({ id: 'a1', score: 90, topic: 'A' }),
                ...others,
                scored({ id: 'a2', score: 79, topic: 'A' }),
                scored({ id: 'last', score: 78 }),
            ],
            NOW,
        );

        expect(ids(placed).slice(-2)).toStrictEqual(['a2', 'last']);
    });

    it('shows a cluster once per tab, led by its best version there, with the others in its Also line', () => {
        const placed = layOut(
            [
                scored({ id: 'best', score: 90, clusterId: 1, source: 'Paper' }),
                scored({ id: 'second', score: 80, clusterId: 1, source: 'Magazine' }),
                scored({ id: 'video', score: 70, clusterId: 1, source: 'Channel', tab: 'watch' }),
            ],
            NOW,
        );
        const [best, video] = placed;

        expect(ids(placed)).toStrictEqual(['best', 'video']);
        expect(best?.also).toStrictEqual([
            { id: 'second', source: 'Magazine', link: 'https://example.com/second', tab: 'read' },
            { id: 'video', source: 'Channel', link: 'https://example.com/video', tab: 'watch' },
        ]);
        expect(best?.ids).toStrictEqual(['best', 'second', 'video']);
        expect(video?.ids).toStrictEqual(['best', 'second', 'video']);
    });

    it('treats a cluster with one version good enough to show as an item on its own', () => {
        const placed = layOut(
            [scored({ id: 'kept', clusterId: 1 }), scored({ id: 'low', score: 30, clusterId: 1 })],
            NOW,
        );

        expect(placed).toMatchObject([{ id: 'kept', ids: ['kept', 'low'], also: [] }]);
    });

    it("fades a score by 2 points a day once its source cadence's days at full score are over", () => {
        const placed = layOut(
            [
                scored({ id: 'daily-fresh', score: 70, cadence: 'daily', seenAt: daysAgo(10) }),
                scored({ id: 'daily-faded', score: 70, cadence: 'daily', seenAt: daysAgo(15) }),
                scored({ id: 'weekly', score: 65, cadence: 'weekly', seenAt: daysAgo(21) }),
                scored({ id: 'monthly', score: 64, cadence: 'monthly', seenAt: daysAgo(90) }),
            ],
            NOW,
        );

        // daily-faded is 5 days past its 10, so 60.
        expect(ids(placed)).toStrictEqual(['daily-fresh', 'weekly', 'monthly', 'daily-faded']);
    });

    it('drops an item once its faded score is below the cut', () => {
        const placed = layOut(
            [
                scored({ id: 'kept', score: 90, cadence: 'weekly', seenAt: daysAgo(41) }),
                scored({ id: 'gone', score: 90, cadence: 'weekly', seenAt: daysAgo(42) }),
            ],
            NOW,
        );

        expect(ids(placed)).toStrictEqual(['kept']);
    });

    it('reads back far enough for a top-scored item from the slowest source, and no further', () => {
        const since = seenSince(NOW);
        const top = (id: string, seenAt: string): Scored => scored({ id, score: 100, cadence: 'monthly', seenAt });
        const justAfter = new Date(Date.parse(since) + 60 * 1000).toISOString();

        expect(ids(layOut([top('last-day', justAfter)], NOW))).toStrictEqual(['last-day']);
        expect(ids(layOut([top('gone', since)], NOW))).toStrictEqual([]);
    });
});

describe('what someone followed has read', () => {
    /** `count` articles of the user's own, from 90 down. */
    function own(count: number): Scored[] {
        return Array.from({ length: count }, (_unused, index) =>
            scored({ id: `own-${String(index + 1)}`, score: 90 - index }),
        );
    }

    function shared(id: string, score: number, ...sharedBy: string[]): Scored {
        return scored({ id, score, category: score < 50 ? 'Lower ranked' : 'keep', sharedBy });
    }

    it('has every third place from the second, best scored first, and what is left of it comes last', () => {
        const placed = layOut(
            [...own(5), shared('s1', 10, 'grace'), shared('s2', 45, 'grace'), shared('s3', 60, 'grace')],
            NOW,
        );

        expect(ids(placed)).toStrictEqual(['own-1', 's3', 'own-2', 'own-3', 's2', 'own-4', 'own-5', 's1']);
    });

    it('takes no more places when several are followed, who take turns, after what more than one has read', () => {
        const placed = layOut(
            [
                ...own(8),
                shared('g1', 40, 'grace'),
                shared('g2', 39, 'grace'),
                shared('h1', 20, 'hedy'),
                shared('both', 10, 'grace', 'hedy'),
            ],
            NOW,
        );

        expect(ids(placed).filter((_id, index) => index % 3 === 1)).toStrictEqual(['both', 'g1', 'h1', 'g2']);
    });

    it('keeps the place its own score gives it when that is higher', () => {
        const placed = layOut([shared('best', 95, 'grace'), ...own(3), shared('other', 20, 'grace')], NOW);

        expect(ids(placed)).toStrictEqual(['best', 'other', 'own-1', 'own-2', 'own-3']);
    });

    it('is placed in each tab apart', () => {
        const video = { ...shared('video', 20, 'grace'), tab: 'watch' } as const;
        const placed = layOut([...own(2), video, shared('article', 20, 'grace')], NOW);

        expect(ids(placed)).toStrictEqual(['own-1', 'article', 'own-2', 'video']);
    });

    it('does not fill the places of what was closed before the latest check', () => {
        const before = own(6).map((item, index) => (index < 3 ? { ...item, isGone: true } : item));
        const placed = layOut([...before, shared('s1', 20, 'grace'), shared('s2', 10, 'grace')], NOW);

        expect(ids(placed)).toStrictEqual(['own-4', 's1', 'own-5', 'own-6', 's2']);
    });
});
