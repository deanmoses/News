import type { Day, TabItem } from '@news/shared';
import { describe, expect, it } from 'vitest';
import { sections, withCards } from './sections.ts';

function items(count: number, tab: TabItem['tab']): TabItem[] {
    return Array.from({ length: count }, (_unused, index) => {
        const id = `${tab}-${String(index)}`;
        return {
            id,
            ids: [id],
            tab,
            link: `https://example.com/${id}`,
            title: id,
            summary: '',
            why: '',
            source: 'Source',
            publishedOn: '2026-12-07' as Day,
            readBy: [],
            image: null,
            icon: null,
            also: [],
        };
    });
}

describe(sections, () => {
    it('shows the top 73 articles: three cards, thirty rows and a list of forty', () => {
        const { read } = sections(items(100, 'read'));

        expect([read.cards.length, read.rows.length, read.list.length]).toStrictEqual([3, 30, 40]);
        expect(read.cards[0]?.id).toBe('read-0');
        expect(read.rows[0]?.id).toBe('read-3');
        expect(read.list[0]?.id).toBe('read-33');
    });

    it('shows the top 33 videos: three cards and thirty rows', () => {
        const { watch } = sections(items(100, 'watch'));

        expect([watch.cards.length, watch.rows.length, watch.list.length]).toStrictEqual([3, 30, 0]);
    });

    it('shows the top 30 podcasts as rows', () => {
        const { listen } = sections(items(100, 'listen'));

        expect([listen.cards.length, listen.rows.length, listen.list.length]).toStrictEqual([0, 30, 0]);
    });

    it('keeps each tab to its own kind, in the order given, so the next one moves up when one is cleared', () => {
        const all = [...items(2, 'watch'), ...items(5, 'read'), ...items(1, 'listen')];
        const { read } = sections(all.filter((item) => item.id !== 'read-1'));

        expect(read.cards.map((item) => item.id)).toStrictEqual(['read-0', 'read-2', 'read-3']);
        expect(read.rows.map((item) => item.id)).toStrictEqual(['read-4']);
    });
});

describe(withCards, () => {
    it.each([
        [3, ['read-0', 'read-1', 'read-2'], ['read-3']],
        [2, ['read-0', 'read-1'], ['read-2', 'read-3']],
        [0, [], ['read-0', 'read-1', 'read-2', 'read-3']],
    ])('keeps %i cards and puts the rest first among the rows', (most, cards, rows) => {
        const section = withCards(sections(items(4, 'read')).read, most);

        expect(section.cards.map((item) => item.id)).toStrictEqual(cards);
        expect(section.rows.map((item) => item.id)).toStrictEqual(rows);
    });
});
