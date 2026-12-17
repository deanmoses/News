import type { Day } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { type LeftOutItem, byReason } from '../../src/reading-view/left-out';

function under(reason: string, count = 1): LeftOutItem[] {
    return Array.from({ length: count }, (_unused, index) => ({
        reason,
        id: `${reason} ${String(index)}`,
        ids: [],
        tab: 'read',
        link: 'https://paper.example/',
        title: 'A title',
        source: 'Paper',
        publishedOn: '2001-06-01' as Day,
        why: '',
        duplicateOf: null,
        readBy: [],
    }));
}

describe(byReason, () => {
    it("puts the user's dislikes in their order, after what is only not good enough and before any other reason", () => {
        const items = [
            ...under('Other', 5),
            ...under('Sport', 3),
            ...under('An old reason', 2),
            ...under('An older reason', 4),
            ...under('Weather'),
            ...under('Aged out'),
            ...under('Lower ranked'),
        ];

        expect(byReason(items, ['Weather', 'Columns', 'Sport']).map(({ reason }) => reason)).toStrictEqual([
            'Lower ranked',
            'Aged out',
            'Weather',
            'Sport',
            'An older reason',
            'An old reason',
            'Other',
        ]);
    });
});
