// @vitest-environment happy-dom
import { API } from '@news/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLACED, openLink, opening, placeOf, watchOpens } from './opening.ts';

const EPISODE = 'https://podcasts.apple.com/us/podcast/a-show/id1000000001?i=1000000002';
const ARTICLE = 'https://paper.example/bridges';
const ID = 'aaaaaaaaa1';

/** A link to the article in the document, inside each of `places`, the outermost first. */
function linked(...places: string[]): HTMLAnchorElement {
    const anchor = document.createElement('a');
    const { href, 'data-opens': opens } = opening(ID, ARTICLE, true);
    anchor.setAttribute('href', href);
    anchor.dataset['opens'] = opens;
    // It opens nothing here.
    anchor.addEventListener('click', (event) => {
        if (anchor.dataset['stops'] === 'yes') event.preventDefault();
    });
    let parent: Element = document.body;
    for (const place of places) {
        const within = document.createElement('div');
        within.setAttribute(PLACED, place);
        parent.append(within);
        parent = within;
    }
    parent.append(anchor);
    return anchor;
}

/** What the Worker was told, each time. */
function told(): unknown[] {
    return vi.mocked(fetch).mock.calls.map(([path, init]): unknown[] => {
        const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        return [path, init?.method, body];
    });
}

afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

describe(opening, () => {
    it('hands an Apple Podcasts episode to the Podcasts app on a Mac, in place', () => {
        expect(opening(ID, EPISODE, true)).toStrictEqual({
            href: 'podcasts://podcasts.apple.com/us/podcast/a-show/id1000000001?i=1000000002',
            target: undefined,
            'data-opens': ID,
        });
    });

    it('opens it as it is on an iPad or iPhone, which hands it to the app itself', () => {
        expect(opening(ID, EPISODE, false)).toStrictEqual({ href: EPISODE, target: '_blank', 'data-opens': ID });
    });

    it('opens anything else in a tab of its own', () => {
        expect(opening(ID, ARTICLE, true)).toStrictEqual({ href: ARTICLE, target: '_blank', 'data-opens': ID });
    });
});

describe(placeOf, () => {
    it('is a tab for what is in no other place', () => {
        expect(placeOf(linked())).toBe('tab');
    });

    it('is the outermost place, so that a section of the search is the search', () => {
        expect(placeOf(linked('left out'))).toBe('left out');
        expect(placeOf(linked('search', 'closed'))).toBe('search');
    });
});

describe(watchOpens, () => {
    it('tells the Worker of a click on an item’s link, or the middle button, and where it was', () => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 })));
        const stop = watchOpens();
        const anchor = linked('left out');

        anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        anchor.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
        // The menu's button opens nothing by itself.
        anchor.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 2 }));
        stop();
        anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        const once = [API.itemOpens, 'POST', { id: ID, place: 'left out' }];
        expect(told()).toStrictEqual([once, once]);
    });

    it('passes over a click that opened nothing, and one on anything else', () => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 })));
        const stop = watchOpens();
        const anchor = linked();
        anchor.dataset['stops'] = 'yes';

        anchor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        stop();

        expect(told()).toStrictEqual([]);
    });
});

describe(openLink, () => {
    it('tells the Worker of the open as a click on the link would, though one that fails opens it all the same', () => {
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')));
        const opened = vi.fn<typeof open>();
        vi.stubGlobal('open', opened);

        openLink(ID, ARTICLE, linked('search'));

        const once = [API.itemOpens, 'POST', { id: ID, place: 'search' }];
        expect(told()).toStrictEqual([once]);
        expect(opened).toHaveBeenCalledExactlyOnceWith(ARTICLE, '_blank', 'noopener');
    });
});
