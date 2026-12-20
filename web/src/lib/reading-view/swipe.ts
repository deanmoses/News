import type { ItemState, Place } from '@news/shared';
import { openLink, placeOf } from './opening.ts';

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
/** How long an item takes to slide away when nothing threw it. */
const SETTLE_MS = 180;
/** How long an item takes to spring back, which goes a little past where it was and returns. */
const SPRING_MS = 260;
const SPRING = 'cubic-bezier(0.3, 1.4, 0.5, 1)';
/**
 * A flick: how fast, in pixels a millisecond, the pointer is going as it lets go for the item to slide away short of
 * the threshold, and how far it must have gone at the least. One as fast the other way springs the item back,
 * however far it went.
 */
const FLICK_SPEED = 0.4;
const FLICK_PX = 24;
/** How far back, in milliseconds, the pointer's speed is taken over. A pointer that rested longer has none. */
const SPEED_MS = 80;
/** The least time, in milliseconds, a thrown item takes to slide away. */
const THROWN_MS = 90;
/** How long, in milliseconds, a phone that can buzzes as the item goes far enough. */
const BUZZ_MS = 10;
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

/**
 * Where an item is while it is swiped: what letting go would mean, how nearly it has gone far enough, 0 to 1, whether
 * it has, so that letting go closes it, and how far it has moved, in pixels, to the right above zero.
 */
export interface Slide {
    state: ItemState;
    strength: number;
    past: boolean;
    moved: number;
}

export interface SwipeOptions {
    /** The item's id, by which an open of it is recorded. */
    id: () => string;
    /** Where a click on the item goes; null for an item only its own links open. */
    link: () => string | null;
    /** Whether only the way that means `read` does anything. The item does not move the other way. */
    onlyRead: () => boolean;
    /** Whether no way does anything, so that the item does not move at all and only opens. */
    frozen?: () => boolean;
    /** Called as the item moves, and with null once it is back at rest. */
    onslide: (slide: Slide | null) => void;
    /**
     * Called once the item has slid away, with what the user meant and where the item is (opening.ts). An item it
     * answers false for springs back.
     */
    onswipe: (state: ItemState, place: Place) => Promise<boolean>;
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

export function swipe({ id, link, onlyRead, frozen, onslide, onswipe }: SwipeOptions): Swipe {
    let item: HTMLElement | null = null;
    /** Whether the item has slid away and what that means is being done, when it answers nothing more. */
    let leaving = false;
    /** The tidying up after a spring back, which a new swipe must not be caught by. */
    let tidying: ReturnType<typeof setTimeout> | undefined;

    /** How far the item goes for a pointer that went `dx`: nowhere on the side that means nothing. */
    function reach(dx: number): number {
        if (frozen?.() === true) {
            return 0;
        }
        return onlyRead() && stateOf(dx) !== 'read' ? 0 : dx;
    }

    /** Moves the item with the pointer. */
    function slide(dx: number): void {
        if (item === null) {
            return;
        }
        // One still springing back is taken up where it is, and follows the pointer at once.
        clearTimeout(tidying);
        item.style.transition = '';
        item.style.transform = `translateX(${String(dx)}px)`;
        // Over the items beside it, which a later one would otherwise be drawn over.
        item.style.zIndex = '1';
        const far = Math.abs(dx) / THRESHOLD;
        onslide({ state: stateOf(dx), strength: Math.min(1, far), past: far > 1, moved: dx });
    }

    /** Springs the item back to where it was. */
    function settle(): void {
        leaving = false;
        onslide(null);
        const node = item;
        if (node === null) {
            return;
        }
        // Nothing bounces for a user who has asked their device for less motion.
        const easing = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'ease' : SPRING;
        node.style.transition = `transform ${String(SPRING_MS)}ms ${easing}, opacity ${String(SETTLE_MS)}ms`;
        node.style.transform = '';
        node.style.opacity = '';
        clearTimeout(tidying);
        tidying = setTimeout(() => {
            node.style.transition = '';
            node.style.zIndex = '';
        }, SPRING_MS + 20);
    }

    async function finish(state: ItemState): Promise<void> {
        // It has slid away and is still where it was drawn.
        if (!(await onswipe(state, item === null ? 'tab' : placeOf(item)))) {
            settle();
        }
    }

    /**
     * Slides the item off to the side, then says so. One thrown from `from` pixels at `speed`, in pixels a
     * millisecond, keeps the speed it was let go at.
     */
    function commit(state: ItemState, from = 0, speed = 0): void {
        if (item === null || leaving) {
            return;
        }
        leaving = true;
        clearTimeout(tidying);
        const left = item.offsetWidth * 1.1 - Math.abs(from);
        const thrown = speed > 0 && left / speed < SETTLE_MS;
        const ms = thrown ? Math.max(THROWN_MS, Math.round(left / speed)) : SETTLE_MS;
        const easing = thrown ? 'linear' : 'ease';
        item.style.zIndex = '1';
        item.style.transition = `transform ${String(ms)}ms ${easing}, opacity ${String(ms)}ms ${easing}`;
        item.style.transform = `translateX(${String(wayOf(state) * 110)}%)`;
        item.style.opacity = '0';
        setTimeout(() => void finish(state), ms);
    }

    function attach(node: HTMLElement): () => void {
        item = node;
        const stop = new AbortController();
        const { signal } = stop;
        let drag: { x: number; y: number; dx: number; active: boolean; past: boolean } | null = null;
        /** Where the pointer has just been, and when, the latest last: what its speed is taken from. */
        let trail: { at: number; x: number }[] = [];
        /** Stops following the pointer across the window, which a drag does only while it lasts. */
        let following: AbortController | null = null;
        let justDragged = false;

        const drop = (): void => {
            drag = null;
            trail = [];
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
            const at = Date.now();
            trail = [...trail.filter((point) => at - point.at <= SPEED_MS), { at, x: event.clientX }];
            slide(drag.dx);
            const past = Math.abs(drag.dx) > THRESHOLD;
            // A finger feels the point where letting go closes the item, on a phone that can buzz. An iPhone cannot.
            if (past && !drag.past && event.pointerType === 'touch' && 'vibrate' in navigator) {
                navigator.vibrate(BUZZ_MS);
            }
            drag.past = past;
        };

        /** How fast the pointer is going as it lets go, in pixels a millisecond, to the right above zero. */
        const speed = (): number => {
            const now = Date.now();
            const recent = trail.filter((point) => now - point.at <= SPEED_MS);
            const first = recent.at(0);
            const last = recent.at(-1);
            if (first === undefined || last === undefined || last.at === first.at) {
                return 0;
            }
            return (last.x - first.x) / (last.at - first.at);
        };

        /** Ends the drag: `event` is the user letting go, or the browser taking the pointer away, which means nothing. */
        const endDrag = (event: PointerEvent): void => {
            if (drag?.active === true) {
                // The click that ends a drag must not also open the article.
                justDragged = true;
                setTimeout(() => {
                    justDragged = false;
                }, CLICK_GUARD_MS);
                // Along the way the item has gone, above zero.
                const along = speed() * Math.sign(drag.dx);
                const far = Math.abs(drag.dx);
                const flicked = along >= FLICK_SPEED && far > FLICK_PX;
                const flickedBack = along <= -FLICK_SPEED;
                if (event.type === 'pointerup' && (far > THRESHOLD || flicked) && !flickedBack) {
                    const state = stateOf(drag.dx);
                    // What a flick short of the threshold meant shows in full as the item goes.
                    onslide({ state, strength: 1, past: true, moved: drag.dx });
                    commit(state, far, Math.max(0, along));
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
                drag = { x: event.clientX, y: event.clientY, dx: 0, active: false, past: false };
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
                    onslide({ state: stateOf(gesture.travelled), strength: 1, past: true, moved: gesture.travelled });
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
                    openLink(id(), to, node);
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
