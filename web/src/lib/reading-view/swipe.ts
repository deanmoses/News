import type { ItemState } from '@news/shared';
import { openLink } from './opening.ts';

// How an item answers the pointer: a swipe one way closes it as `read`, the other way as `skipped`, and a click
// anywhere on it opens the article. Ported from the prototype. This is the gesture alone: it moves the item and says
// what is happening, and Swipe.svelte draws what the user sees over it.

/**
 * Which way a swipe that means `read` goes: 1 for right, -1 for left. The other way means `skipped`.
 * Right, as iOS has it: Mail marks a message read to the right and deletes to the left. Every other part of the app
 * takes the direction from here.
 */
const READ_WAY = 1;

/** How far, in pixels, a swipe has to go to count. Short of it the item springs back. */
const THRESHOLD = 110;
const SETTLE_MS = 180;
/**
 * How far sideways, in pixels, the pointer goes before a press becomes a swipe, and how much further than vertically.
 */
const START_PX = 8;
const START_SLOPE = 1.2;
/** How far vertically, in pixels, before a press is taken for scrolling. */
const SCROLL_PX = 12;
/** How long after a drag ends the click that ends it is ignored. */
const CLICK_GUARD_MS = 60;
/** How long after the last wheel event a trackpad swipe short of the threshold springs back. */
const WHEEL_REST_MS = 160;
/**
 * How long a trackpad swipe that removed an item keeps its momentum from another, and by how much more momentum extends
 * it.
 */
const WHEEL_LOCK_MS = 500;
const WHEEL_LOCK_MORE_MS = 250;

/** Where an item is while it is swiped: what letting go would mean, and how nearly it has gone far enough, 0 to 1. */
export interface Slide {
    state: ItemState;
    strength: number;
}

export interface SwipeOptions {
    /** Where a click on the item goes; null for an item only its own links open. */
    link: () => string | null;
    /** Whether only the way that means `read` does anything. The item does not move the other way. */
    onlyRead: () => boolean;
    /** Called as the item moves, and with null once it is back at rest. */
    onslide: (slide: Slide | null) => void;
    /** Called once the item has slid away, with what the user meant. An item it answers false for springs back. */
    onswipe: (state: ItemState) => Promise<boolean>;
}

export interface Swipe {
    /** Makes `node` swipeable and clickable. Answers a function that stops it. */
    attach: (node: HTMLElement) => () => void;
    /** Slides the item away as a swipe would: what its buttons do. */
    commit: (state: ItemState) => void;
}

// A two-finger trackpad swipe keeps sending wheel events after the fingers lift. One gesture's momentum must not
// remove a second item, so the items share what the trackpad is doing.
let lockedUntil = 0;
let wheeling: {
    node: HTMLElement;
    travelled: number;
    timer: ReturnType<typeof setTimeout> | undefined;
    settle: () => void;
} | null = null;

/** What letting go of an item moved `dx` pixels would mean. */
function stateOf(dx: number): ItemState {
    return Math.sign(dx) === READ_WAY ? 'read' : 'skipped';
}

/** Which way an item slides off for `state`: 1 for right, -1 for left. */
function wayOf(state: ItemState): number {
    return state === 'read' ? READ_WAY : -READ_WAY;
}

export function swipe({ link, onlyRead, onslide, onswipe }: SwipeOptions): Swipe {
    let item: HTMLElement | null = null;
    /** Whether the item has slid away and what that means is being done, when it answers nothing more. */
    let leaving = false;

    /** How far the item goes for a pointer that went `dx`: nowhere on the side that means nothing. */
    function reach(dx: number): number {
        return onlyRead() && stateOf(dx) !== 'read' ? 0 : dx;
    }

    /** Moves the item with the pointer. */
    function slide(dx: number): void {
        if (item === null) {
            return;
        }
        item.style.transform = `translateX(${String(dx)}px)`;
        // Over the items beside it, which a later one would otherwise be drawn over.
        item.style.zIndex = '1';
        onslide({ state: stateOf(dx), strength: Math.min(1, Math.abs(dx) / THRESHOLD) });
    }

    /** Springs the item back to where it was. */
    function settle(): void {
        leaving = false;
        onslide(null);
        const node = item;
        if (node === null) {
            return;
        }
        node.style.transition = `transform ${String(SETTLE_MS)}ms, opacity ${String(SETTLE_MS)}ms`;
        node.style.transform = '';
        node.style.opacity = '';
        setTimeout(() => {
            node.style.transition = '';
            node.style.zIndex = '';
        }, SETTLE_MS + 20);
    }

    async function finish(state: ItemState): Promise<void> {
        if (!(await onswipe(state))) {
            settle();
        }
    }

    /** Slides the item off to the side, then says so. */
    function commit(state: ItemState): void {
        if (item === null || leaving) {
            return;
        }
        leaving = true;
        item.style.zIndex = '1';
        item.style.transition = `transform ${String(SETTLE_MS)}ms, opacity ${String(SETTLE_MS)}ms`;
        item.style.transform = `translateX(${String(wayOf(state) * 110)}%)`;
        item.style.opacity = '0';
        setTimeout(() => void finish(state), SETTLE_MS);
    }

    function attach(node: HTMLElement): () => void {
        item = node;
        const stop = new AbortController();
        const { signal } = stop;
        let drag: { x: number; y: number; dx: number; active: boolean } | null = null;
        /** Stops following the pointer across the window, which a drag does only while it lasts. */
        let following: AbortController | null = null;
        let justDragged = false;

        const drop = (): void => {
            drag = null;
            following?.abort();
            following = null;
        };

        const move = (event: PointerEvent): void => {
            if (drag === null) {
                return;
            }
            const dx = event.clientX - drag.x;
            const dy = event.clientY - drag.y;
            if (!drag.active) {
                if (Math.abs(dx) > START_PX && Math.abs(dx) > Math.abs(dy) * START_SLOPE) {
                    drag.active = true;
                } else {
                    // Mostly vertical: the user is scrolling, not swiping.
                    if (Math.abs(dy) > SCROLL_PX) {
                        drop();
                    }
                    return;
                }
            }
            drag.dx = reach(dx);
            slide(drag.dx);
        };

        /** Ends the drag: `event` is the user letting go, or the browser taking the pointer away, which means nothing. */
        const endDrag = (event: PointerEvent): void => {
            if (drag?.active === true) {
                // The click that ends a drag must not also open the article.
                justDragged = true;
                setTimeout(() => {
                    justDragged = false;
                }, CLICK_GUARD_MS);
                if (event.type === 'pointerup' && Math.abs(drag.dx) > THRESHOLD) {
                    commit(stateOf(drag.dx));
                } else {
                    settle();
                }
            }
            drop();
        };

        // Mouse drag and touch swipe.
        node.addEventListener(
            'pointerdown',
            (event) => {
                const onButton = event.target instanceof Element && event.target.closest('button') !== null;
                if (event.button !== 0 || onButton || leaving) {
                    return;
                }
                drop();
                drag = { x: event.clientX, y: event.clientY, dx: 0, active: false };
                following = new AbortController();
                const during = { signal: AbortSignal.any([signal, following.signal]) };
                addEventListener('pointermove', move, during);
                addEventListener('pointerup', endDrag, during);
                addEventListener('pointercancel', endDrag, during);
            },
            { signal },
        );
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
                if (leaving) {
                    return;
                }
                const now = Date.now();
                if (now < lockedUntil) {
                    // Leftover momentum from the swipe that just removed an item.
                    lockedUntil = Math.max(lockedUntil, now + WHEEL_LOCK_MORE_MS);
                    return;
                }
                if (wheeling?.node !== node) {
                    wheeling?.settle();
                    wheeling = { node, travelled: 0, timer: undefined, settle };
                }
                const gesture = wheeling;
                gesture.travelled = reach(gesture.travelled - event.deltaX);
                clearTimeout(gesture.timer);
                if (Math.abs(gesture.travelled) > THRESHOLD) {
                    lockedUntil = now + WHEEL_LOCK_MS;
                    wheeling = null;
                    commit(stateOf(gesture.travelled));
                } else {
                    slide(gesture.travelled);
                    gesture.timer = setTimeout(() => {
                        settle();
                        wheeling = null;
                    }, WHEEL_REST_MS);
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
                const to = link();
                if (to !== null && target?.closest('a, button') === null) {
                    openLink(to);
                }
            },
            { capture: true, signal },
        );

        return () => {
            stop.abort();
            if (wheeling?.node === node) {
                clearTimeout(wheeling.timer);
                wheeling = null;
            }
            item = null;
        };
    }

    return { attach, commit };
}
