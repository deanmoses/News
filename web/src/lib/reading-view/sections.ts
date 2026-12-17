import type { TabItem } from '@news/shared';

// Each tab shows only the top of its list. Lower-ranked items move in as the user clears those above.
const CARDS = 3;
const ROWS = 30;
const LIST = 40;

/**
 * A tab's items as the reading view lays them out: cards with a large image, then rows with a thumbnail, then a compact
 * list. The tab draws as rows the cards that do not fit in one line, which on a phone is all of them.
 */
export interface Section {
    cards: TabItem[];
    rows: TabItem[];
    list: TabItem[];
}

/** `section` with at most `most` cards. The rest become its first rows, so that nothing is hidden or out of order. */
export function withCards({ cards, rows, list }: Section, most: number): Section {
    return { cards: cards.slice(0, most), rows: [...cards.slice(most), ...rows], list };
}

/** What each tab shows of `items`, which are best first and still to be read. */
export function sections(items: readonly TabItem[]): { read: Section; watch: Section; listen: Section } {
    const read = items.filter((item) => item.tab === 'read');
    const watch = items.filter((item) => item.tab === 'watch');
    const listen = items.filter((item) => item.tab === 'listen');
    return {
        read: {
            cards: read.slice(0, CARDS),
            rows: read.slice(CARDS, CARDS + ROWS),
            list: read.slice(CARDS + ROWS, CARDS + ROWS + LIST),
        },
        watch: { cards: watch.slice(0, CARDS), rows: watch.slice(CARDS, CARDS + ROWS), list: [] },
        listen: { cards: [], rows: listen.slice(0, ROWS), list: [] },
    };
}
