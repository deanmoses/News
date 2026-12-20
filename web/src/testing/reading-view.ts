import { type READING_VIEW, type SourceKind, TAUGHT_AFTER } from '@news/shared';
import { type Component, mount, unmount } from 'svelte';
import type { InferInput } from 'valibot';
import { onTestFinished } from 'vitest';
import ReadingViewLayout from '../routes/(reading)/+layout.svelte';
import { load as loadReadingView } from '../routes/(reading)/+layout.ts';
import TabPage from '../routes/(reading)/[[tab=tab]]/+page.svelte';
import SearchPage from '../routes/(reading)/search/+page.svelte';
import { loaded, page } from './pages.ts';
import Within from './Within.svelte';

// What the tests of the reading view share: a reading view with something of every shape in it, and how it is drawn.

export type View = InferInput<typeof READING_VIEW>;

export const LINE = {
    ids: ['line'],
    tab: 'read' as SourceKind,
    link: 'https://paper.example/line',
    title: 'A line',
    source: 'Paper',
    publishedOn: '2026-12-07',
    readBy: [],
};
export const LEFT_OUT: View['leftOut'] = [
    {
        reason: 'Lower ranked',
        items: [
            {
                ...LINE,
                id: 'low',
                title: 'A dull canal',
                why: 'Nothing new in it',
                duplicateOf: null,
                readBy: ['ada'],
            },
            {
                ...LINE,
                id: 'again',
                title: 'The bridge once more',
                why: '',
                duplicateOf: {
                    id: 'first',
                    link: 'https://paper.example/first',
                    title: 'The bridge first',
                    source: 'Letter',
                },
            },
        ],
    },
];

/** Items of one tab, each with all that an item can have. */
export function items(tab: SourceKind, count: number): View['items'] {
    return Array.from({ length: count }, (_unused, index) => {
        const id = `${tab}-${String(index)}`;
        return {
            id,
            ids: [id],
            tab,
            link: `https://paper.example/${id}`,
            title: `Title of ${id}.`,
            summary: `Summary of ${id}.`,
            why: `Why ${id}.`,
            source: 'Paper',
            publishedOn: '2025-12-07',
            image: 'https://paper.example/image.jpg',
            icon: '/api/icon/paper.example',
            also: [{ id: `${id}-also`, source: 'Channel', link: `https://channel.example/${id}`, tab: 'watch' }],
            readBy: ['ada', 'grace'],
        };
    });
}

export const VIEW: View = {
    // Enough articles for cards, rows and the compact list under them.
    items: [...items('read', 40), ...items('watch', 4), ...items('listen', 2)],
    leftOut: LEFT_OUT,
    hasClosed: { read: ['read'], skipped: ['read'] },
    timesDone: { read: TAUGHT_AFTER, skipped: TAUGHT_AFTER, restore: TAUGHT_AFTER, retract: TAUGHT_AFTER },
    setup: null,
    blank: null,
    isComing: false,
    trial: null,
    run: { at: '2026-12-07T12:00:00.000Z', health: 'failed' },
};
export const EMPTY: View = {
    items: [],
    leftOut: [],
    hasClosed: { read: ['read'], skipped: ['read'] },
    timesDone: { read: TAUGHT_AFTER, skipped: TAUGHT_AFTER, restore: TAUGHT_AFTER, retract: TAUGHT_AFTER },
    setup: null,
    blank: null,
    isComing: false,
    trial: null,
    run: null,
};

/**
 * Draws the tab or the search that the address names, inside the layout they share, until the test ends. Answers
 * what goes to another tab.
 */
export async function drawReading(): Promise<(tab: SourceKind) => void> {
    const isSearch = page.url.pathname === '/search';
    page.route.id = isSearch ? '/(reading)/search' : '/(reading)/[[tab=tab]]';
    const drawn: { go: (params: object) => void } = mount(Within, {
        target: document.body,
        props: {
            layout: ReadingViewLayout as Component<object>,
            page: (isSearch ? SearchPage : TabPage) as Component<object>,
            data: await loaded(loadReadingView),
            params: page.params,
        },
    });
    onTestFinished(async () => unmount(drawn));
    return (tab) => {
        drawn.go({ tab });
    };
}

/** What each tab is called. */
export function tabs(): string[] {
    return [...document.querySelectorAll('nav[aria-label="Tabs"] a')].map((tab) => tab.textContent.trim());
}

/** What the tab showing is called. */
export function current(): string | undefined {
    return document.querySelector('nav[aria-label="Tabs"] a[aria-current="page"]')?.textContent.trim();
}
