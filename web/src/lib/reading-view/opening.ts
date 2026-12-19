import { API, PLACE, type Place } from '@news/shared';
import * as valibot from 'valibot';

// Where a link opens. An item opens in a tab of its own, except a podcast episode's page in Apple Podcasts on a Mac:
// a browser there shows Apple's web player, so the app hands the episode to the Podcasts app by its `podcasts:`
// address instead, in place, which leaves no empty tab behind. An iPad or iPhone opens the `https:` address in the
// app itself, and would ask first for a `podcasts:` one.
//
// Each open is told to the Worker, by the item's id and with where the user was (`item_open`), so that they can be told
// of their own reading when they ask. The link stays the publisher's own, never one of ours that sends the user on, so
// what a user sees, copies and shares is the real address. That is why some opens are missed: a link opened from the
// browser's own menu, or dragged to a tab, is no click.

const APPLE_PODCASTS = 'https://podcasts.apple.com/';

/** The attribute that marks a link as an item's, and holds the item's id. */
const OPENS = 'data-opens';
/** The attribute by which InPlace.svelte says where the items inside it are. */
export const PLACED = 'data-place';

const AN_ITEMS_LINK = 'a[data-opens]';
const IN_A_PLACE = '[data-place]';

/** What an `<a>` needs to open a link: where it goes, and in a tab of its own unless it goes to an app. */
export interface Opening {
    href: string;
    target: '_blank' | undefined;
    [OPENS]: string;
}

/** Whether this is a computer without a touch screen: a Mac, where an iPad also says it is one. */
function isDesktop(): boolean {
    return typeof navigator !== 'undefined' && navigator.maxTouchPoints === 0;
}

/** How to open `link`, which is that of the item `id`. */
export function opening(id: string, link: string, desktop = isDesktop()): Opening {
    return desktop && link.startsWith(APPLE_PODCASTS)
        ? { href: `podcasts://${link.slice('https://'.length)}`, target: undefined, [OPENS]: id }
        : { href: link, target: '_blank', [OPENS]: id };
}

/**
 * Where the user is when they act on `element`, be it to open an item or to close one: the outermost place it is in,
 * since the search has sections of its own.
 */
export function placeOf(element: Element): Place {
    let place: Place = 'tab';
    let within = element.closest(IN_A_PLACE);
    while (within !== null) {
        const named = valibot.safeParse(PLACE, within.getAttribute(PLACED));
        if (named.success) {
            place = named.output;
        }
        within = within.parentElement?.closest(IN_A_PLACE) ?? null;
    }
    return place;
}

/** Tells the Worker of an open. Nothing waits for it, and one that fails is lost: the user is opening an article. */
async function record(id: string, place: Place): Promise<void> {
    try {
        await fetch(API.itemOpens, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id, place }),
            // So that it is sent even if the page is left for the article.
            keepalive: true,
        });
    } catch {
        // Lost, as said.
    }
}

/** Opens `link` as a click on its `<a>` would, for a click on `within`, the item `id` that it is of. */
export function openLink(id: string, link: string, within: Element): void {
    void record(id, placeOf(within));
    const { href, target } = opening(id, link);
    if (target === undefined) {
        location.assign(href);
    } else {
        open(href, target, 'noopener');
    }
}

/**
 * Records every open of an item's link anywhere in the document, by a click, a key or the middle button, until what it
 * returns is called. A click that something stopped, as at the end of a swipe, opens nothing and is not recorded.
 */
export function watchOpens(): () => void {
    const stop = new AbortController();
    const opened = (event: MouseEvent): void => {
        const link = event.target instanceof Element ? event.target.closest(AN_ITEMS_LINK) : null;
        const id = link?.getAttribute(OPENS) ?? null;
        // The middle button alone opens a link among those that are not the first.
        if (
            link === null ||
            id === null ||
            event.defaultPrevented ||
            (event.type === 'auxclick' && event.button !== 1)
        ) {
            return;
        }
        void record(id, placeOf(link));
    };
    document.addEventListener('click', opened, { signal: stop.signal });
    document.addEventListener('auxclick', opened, { signal: stop.signal });
    return () => {
        stop.abort();
    };
}
