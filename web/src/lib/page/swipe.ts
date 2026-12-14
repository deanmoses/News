import type { ItemState } from '@news/shared';
import type { Attachment } from 'svelte/attachments';

// How an item answers the pointer: a swipe right means "I've read it", a swipe left "I won't read it", and a click
// anywhere on it opens the article. Ported from the prototype, which the reader likes as it is. The closed list uses
// the same swipe, with its own words, to put an item back.

/** How far, in pixels, a swipe has to go to count. Short of it the item springs back. */
const THRESHOLD = 110;
const SETTLE_MS = 180;

/** What the overlay says while an item is swiped: `read` for a swipe right, `skipped` for one left. */
export type SwipeLabels = Readonly<Record<ItemState, string>>;
const LABELS: SwipeLabels = { read: "✓  I've read it", skipped: "✕  I won't read it" };

// A two-finger trackpad swipe keeps sending wheel events after the fingers lift. One gesture's momentum must not
// remove a second item, so the items share what the trackpad is doing.
let lockedUntil = 0;
let wheeling: { node: HTMLElement; travelled: number; timer: ReturnType<typeof setTimeout> | undefined } | null = null;

function overlay(node: HTMLElement): HTMLElement | null {
    return node.querySelector<HTMLElement>('[data-swipe]');
}

/** Moves the item with the pointer and shows, more strongly the further it goes, what letting go would mean. */
function slide(node: HTMLElement, dx: number, labels: SwipeLabels): void {
    node.style.transform = `translateX(${String(dx)}px)`;
    // The item's component hides its buttons while this is set.
    node.toggleAttribute('data-swiping', true);
    const label = overlay(node);
    if (label === null) {
        return;
    }
    const state: ItemState = dx > 0 ? 'read' : 'skipped';
    label.dataset['swipe'] = state;
    label.textContent = labels[state];
    label.style.opacity = String(Math.min(1, Math.abs(dx) / THRESHOLD));
}

/** Springs the item back to where it was. */
function settle(node: HTMLElement): void {
    node.style.transition = `transform ${String(SETTLE_MS)}ms`;
    node.style.transform = '';
    node.toggleAttribute('data-swiping', false);
    const label = overlay(node);
    if (label !== null) {
        label.style.opacity = '0';
    }
    setTimeout(() => {
        node.style.transition = '';
    }, SETTLE_MS + 20);
}

/**
 * Makes an item swipeable and clickable.
 *
 * @param link where a click on the item goes; null for an item only its own links open
 * @param clear called once the item has slid away, with what the reader meant
 * @param labels what the overlay says for each direction
 */
export function swipe(
    link: string | null,
    clear: (state: ItemState) => void,
    labels: SwipeLabels = LABELS,
): Attachment<HTMLElement> {
    return (node) => {
        const stop = new AbortController();
        const { signal } = stop;
        let drag: { x: number; y: number; dx: number; active: boolean } | null = null;
        let justDragged = false;

        /** Slides the item off to the side it was heading for, then clears it. */
        const commit = (dx: number): void => {
            node.style.transition = `transform ${String(SETTLE_MS)}ms, opacity ${String(SETTLE_MS)}ms`;
            node.style.transform = `translateX(${String(Math.sign(dx) * 110)}%)`;
            node.style.opacity = '0';
            setTimeout(() => {
                clear(dx > 0 ? 'read' : 'skipped');
            }, SETTLE_MS);
        };

        // Mouse drag and touch swipe.
        node.addEventListener(
            'pointerdown',
            (event) => {
                const onButton = event.target instanceof Element && event.target.closest('button') !== null;
                if (event.button === 0 && !onButton) {
                    drag = { x: event.clientX, y: event.clientY, dx: 0, active: false };
                }
            },
            { signal },
        );
        addEventListener(
            'pointermove',
            (event) => {
                if (drag === null) {
                    return;
                }
                const dx = event.clientX - drag.x;
                const dy = event.clientY - drag.y;
                if (!drag.active) {
                    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                        drag.active = true;
                    } else {
                        // Mostly vertical: the reader is scrolling, not swiping.
                        if (Math.abs(dy) > 12) {
                            drag = null;
                        }
                        return;
                    }
                }
                drag.dx = dx;
                slide(node, dx, labels);
            },
            { signal },
        );
        const endDrag = (): void => {
            if (drag?.active === true) {
                // The click that ends a drag must not also open the article.
                justDragged = true;
                setTimeout(() => {
                    justDragged = false;
                }, 60);
                if (Math.abs(drag.dx) > THRESHOLD) {
                    commit(drag.dx);
                } else {
                    settle(node);
                }
            }
            drag = null;
        };
        addEventListener('pointerup', endDrag, { signal });
        addEventListener('pointercancel', endDrag, { signal });
        // The browser would otherwise start dragging the image or link under the pointer.
        node.addEventListener(
            'dragstart',
            (event) => {
                event.preventDefault();
            },
            { signal },
        );

        // Two-finger trackpad swipe.
        node.addEventListener(
            'wheel',
            (event) => {
                if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
                    return;
                }
                event.preventDefault();
                const now = Date.now();
                if (now < lockedUntil) {
                    // Leftover momentum from the swipe that just removed an item.
                    lockedUntil = Math.max(lockedUntil, now + 250);
                    return;
                }
                if (wheeling?.node !== node) {
                    if (wheeling !== null) {
                        settle(wheeling.node);
                    }
                    wheeling = { node, travelled: 0, timer: undefined };
                }
                const gesture = wheeling;
                gesture.travelled -= event.deltaX;
                clearTimeout(gesture.timer);
                if (Math.abs(gesture.travelled) > THRESHOLD) {
                    lockedUntil = now + 500;
                    wheeling = null;
                    commit(gesture.travelled);
                } else {
                    slide(node, gesture.travelled, labels);
                    gesture.timer = setTimeout(() => {
                        settle(node);
                        wheeling = null;
                    }, 160);
                }
            },
            { passive: false, signal },
        );

        // A click anywhere on the item opens the article, when it has one to open; its own links and buttons do what
        // they say.
        node.addEventListener(
            'click',
            (event) => {
                if (justDragged) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                const target = event.target instanceof Element ? event.target : null;
                const button = target?.closest<HTMLElement>('button[data-clear]');
                if (button !== null && button !== undefined) {
                    commit(button.dataset['clear'] === 'read' ? 1 : -1);
                } else if (link !== null && target?.closest('a') === null) {
                    open(link, '_blank', 'noopener');
                }
            },
            { capture: true, signal },
        );

        return () => {
            stop.abort();
        };
    };
}
