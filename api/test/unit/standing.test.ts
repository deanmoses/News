import type { Moment } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { type Stood, standings } from '../../src/reading-view/standing';

const NOW = new Date('2026-12-14T12:00:00Z');

/** When an item seen `days` days before NOW was first seen. */
function daysAgo(days: number): string {
    return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

/** A fresh item good enough to make the cut that the user has not touched, with whatever a test says differs. */
function stood(fields: Partial<Stood> & { id: string }): Stood {
    return {
        score: 80,
        category: 'keep',
        sharedBy: [],
        cadence: 'daily',
        seenAt: daysAgo(1),
        clusterId: null,
        state: null,
        closedAt: null,
        ...fields,
    };
}

/** Where each of `rows` stands, as `id: where`. */
function placed(rows: readonly Stood[]): Record<string, string> {
    return Object.fromEntries([...standings(rows, NOW)].map(([id, stand]) => [id, stand.is]));
}

describe(standings, () => {
    it('has what someone followed has read make the cut however low it ranks or old it is, but not against a dislike', () => {
        const sharedBy = ['grace'];
        const where = placed([
            stood({ id: 'low', score: 10, category: 'Lower ranked', sharedBy }),
            stood({ id: 'old', seenAt: daysAgo(200), sharedBy }),
            stood({ id: 'disliked', score: 49, category: 'Sports', sharedBy }),
            stood({ id: 'unscorable', score: 0, category: 'Could not be scored', sharedBy }),
            stood({
                id: 'closed',
                sharedBy,
                state: 'skipped',
                closedAt: '2026-12-14T08:00:00.000Z' as Moment,
            }),
        ]);

        expect(where).toStrictEqual({
            low: 'madeCut',
            old: 'madeCut',
            disliked: 'leftOut',
            unscorable: 'leftOut',
            closed: 'skipped',
        });
    });

    it('says whether an open item made the cut, was left out or aged out, by its score and its age', () => {
        const where = placed([
            stood({ id: 'fresh' }),
            stood({ id: 'edge', score: 50 }),
            stood({ id: 'low', score: 49 }),
            stood({ id: 'old', seenAt: daysAgo(60) }),
            stood({ id: 'old-and-low', score: 20, seenAt: daysAgo(60) }),
        ]);

        expect(where).toStrictEqual({
            fresh: 'madeCut',
            edge: 'madeCut',
            low: 'leftOut',
            old: 'agedOut',
            'old-and-low': 'leftOut',
        });
    });

    it('puts a closed item where the user put it, however it scored and however old it is', () => {
        const at = '2026-12-10T08:00:00.000Z' as Moment;
        const where = standings(
            [
                stood({ id: 'read', state: 'read', closedAt: at }),
                stood({ id: 'low', score: 20, state: 'skipped', closedAt: at }),
                stood({ id: 'old', seenAt: daysAgo(60), state: 'read', closedAt: at }),
            ],
            NOW,
        );

        expect(Object.fromEntries(where)).toStrictEqual({
            read: { is: 'read', closedAt: at },
            low: { is: 'skipped', closedAt: at },
            old: { is: 'read', closedAt: at },
        });
    });

    it('closes a cluster as one, as its version closed last was, even once that version has aged out', () => {
        const where = standings(
            [
                stood({ id: 'first', clusterId: 1, state: 'read', closedAt: '2026-12-10T08:00:00.000Z' as Moment }),
                stood({
                    id: 'last',
                    clusterId: 1,
                    seenAt: daysAgo(60),
                    state: 'skipped',
                    closedAt: '2026-12-11T08:00:00.000Z' as Moment,
                }),
                stood({ id: 'joined-later', clusterId: 1 }),
                stood({ id: 'another-cluster', clusterId: 2 }),
            ],
            NOW,
        );

        expect(where.get('joined-later')).toStrictEqual({ is: 'skipped', closedAt: '2026-12-11T08:00:00.000Z' });
        expect(where.get('first')?.is).toBe('read');
        expect(where.get('another-cluster')?.is).toBe('madeCut');
    });

    it('closes every version of a cluster whichever is closed, whether or not either made the cut', () => {
        const at = '2026-12-10T08:00:00.000Z' as Moment;
        const where = placed([
            stood({ id: 'low-closed', clusterId: 1, score: 20, state: 'skipped', closedAt: at }),
            stood({ id: 'good', clusterId: 1 }),
            stood({ id: 'good-closed', clusterId: 2, state: 'read', closedAt: at }),
            stood({ id: 'low', clusterId: 2, score: 20 }),
            stood({ id: 'low-open', clusterId: 3, score: 20 }),
        ]);

        expect(where).toStrictEqual({
            'low-closed': 'skipped',
            good: 'skipped',
            'good-closed': 'read',
            low: 'read',
            'low-open': 'leftOut',
        });
    });
});
