// @vitest-environment happy-dom
import type { ItemState, Place } from '@news/shared';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { PLACED } from './opening.ts';
import { type Slide, type Swipe, type SwipeOptions, swipe } from './swipe.ts';

const LINK = 'https://paper.example/canal';
const ID = 'aaaaaaaaa1';
/** How long an item takes to slide away. */
const GONE_MS = 180;

/** An item on the page that can be swiped, and what came of it. */
interface Item {
    node: HTMLElement;
    gesture: Swipe;
    stop: () => void;
    /** What it was swiped away as, each time. */
    swiped: ItemState[];
    /** Where it was said to be, each time. */
    places: Place[];
    /** What it showed as it moved, null for at rest. */
    slides: (Slide | null)[];
}

/** Puts an item on the page, with words, a link and a button of its own in it. */
function item({ link = LINK, onlyRead = false, isDone = true }: Partial<Shape> = {}): Item {
    const node = document.createElement('article');
    node.innerHTML = '<p>A canal</p><a href="#also">Also</a><button type="button">Nope</button>';
    document.body.append(node);
    const swiped: ItemState[] = [];
    const places: Place[] = [];
    const slides: (Slide | null)[] = [];
    const options: SwipeOptions = {
        id: () => ID,
        link: () => link,
        onlyRead: () => onlyRead,
        onslide: (slide) => {
            slides.push(slide);
        },
        onswipe: async (state, place) => {
            swiped.push(state);
            places.push(place);
            return isDone;
        },
    };
    const gesture = swipe(options);
    const stop = gesture.attach(node);
    onTestFinished(() => {
        stop();
        node.remove();
    });
    return { node, gesture, stop, swiped, places, slides };
}

interface Shape {
    link: string | null;
    onlyRead: boolean;
    /** Whether what a swipe means could be done. */
    isDone: boolean;
}

/** Sends the pointer's event from a part of the item, so far from where it was pressed. */
function point({ node }: Item, type: string, [x, y]: [number, number] = [0, 0], part = 'p', button = 0): void {
    const at = { clientX: 500 + x, clientY: 500 + y };
    node.querySelector(part)?.dispatchEvent(new PointerEvent(type, { bubbles: true, button, ...at }));
}

/** Presses the item, goes through each of `path` and lets go, which the browser follows with a click. */
function drag(story: Item, ...path: [number, number][]): void {
    point(story, 'pointerdown');
    for (const at of path) {
        point(story, 'pointermove', at);
    }
    point(story, 'pointerup', path.at(-1));
    click(story);
}

function click({ node }: Item, part = 'p'): void {
    node.querySelector(part)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

/** One event of a two-finger swipe, which goes the other way from the item. Answers whether the browser may scroll. */
function wheel({ node }: Item, deltaX: number, deltaY = 0): boolean {
    return node.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true }));
}

let clock = Date.now();

beforeEach(() => {
    // The items share what the trackpad did last, so each test is long after the one before.
    clock += 60_000;
    vi.useFakeTimers({ now: clock });
    vi.spyOn(window, 'open').mockReturnValue(null);
    // An open is recorded too, which is opening.ts's to test: without this each would be sent to whatever is listening.
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response()));
});

afterEach(() => {
    vi.useRealTimers();
});

describe('dragging an item', () => {
    it.each<{ way: string; dx: number; state: ItemState }>([
        { way: 'right', dx: 111, state: 'read' },
        { way: 'left', dx: -111, state: 'skipped' },
    ])('far enough to the $way slides it away as $state', async ({ dx, state }) => {
        const story = item();

        drag(story, [dx / 2, 0], [dx, 0]);

        expect(story.slides).toStrictEqual([
            { state, strength: 111 / 2 / 110, past: false, moved: dx / 2 },
            { state, strength: 1, past: true, moved: dx },
            { state, strength: 1, past: true, moved: dx },
        ]);
        expect(story.node.style.opacity).toBe('0');
        // Only once it has gone.
        expect(story.swiped).toStrictEqual([]);

        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.swiped).toStrictEqual([state]);
        expect(open).not.toHaveBeenCalled();
    });

    it('not far enough springs it back, and opens nothing', async () => {
        const story = item();

        drag(story, [110, 0]);

        expect(story.node.style.transform).toBe('');
        expect(story.slides.at(-1)).toBeNull();

        // The browser's click can come a moment after.
        await vi.advanceTimersByTimeAsync(59);
        click(story);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.swiped).toStrictEqual([]);
        expect(open).not.toHaveBeenCalled();

        // The next click is one the user means.
        click(story);

        expect(open).toHaveBeenCalledExactlyOnceWith(LINK, '_blank', 'noopener');
    });

    it('back to where it was changes the user’s mind', async () => {
        const story = item();

        drag(story, [200, 0], [5, 0]);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.swiped).toStrictEqual([]);
        expect(story.node.style.transform).toBe('');
    });

    it.each<{ way: string; dx: number; state: ItemState }>([
        { way: 'right', dx: 60, state: 'read' },
        { way: 'left', dx: -60, state: 'skipped' },
    ])('a short way to the $way, fast, flicks it away as $state', async ({ dx, state }) => {
        const story = item();

        point(story, 'pointerdown');
        point(story, 'pointermove', [dx / 2, 0]);
        await vi.advanceTimersByTimeAsync(50);
        point(story, 'pointermove', [dx, 0]);
        point(story, 'pointerup', [dx, 0]);

        // What it meant shows in full as it goes.
        expect(story.slides.at(-1)).toStrictEqual({ state, strength: 1, past: true, moved: dx });

        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.swiped).toStrictEqual([state]);
    });

    it('a short way, then resting there, springs it back', async () => {
        const story = item();

        point(story, 'pointerdown');
        point(story, 'pointermove', [30, 0]);
        await vi.advanceTimersByTimeAsync(50);
        point(story, 'pointermove', [60, 0]);
        await vi.advanceTimersByTimeAsync(81);
        point(story, 'pointerup', [60, 0]);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.swiped).toStrictEqual([]);
        expect(story.node.style.transform).toBe('');
    });

    it('far enough, then flicked back, changes the user’s mind', async () => {
        const story = item();

        point(story, 'pointerdown');
        point(story, 'pointermove', [200, 0]);
        await vi.advanceTimersByTimeAsync(50);
        point(story, 'pointermove', [150, 0]);
        point(story, 'pointerup', [150, 0]);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.swiped).toStrictEqual([]);
        expect(story.node.style.transform).toBe('');
    });

    it('goes at the speed it was thrown, and no slower than one let go', async () => {
        const story = item();
        vi.spyOn(story.node, 'offsetWidth', 'get').mockReturnValue(400);

        // 2 pixels a millisecond, with 240 of the 440 left to go.
        point(story, 'pointerdown');
        point(story, 'pointermove', [100, 0]);
        await vi.advanceTimersByTimeAsync(50);
        point(story, 'pointermove', [200, 0]);
        point(story, 'pointerup', [200, 0]);

        expect(story.node.style.transition).toBe('transform 120ms linear, opacity 120ms linear');

        await vi.advanceTimersByTimeAsync(120);

        expect(story.swiped).toStrictEqual(['read']);
    });

    it('takes up one that is springing back, to follow the pointer at once', async () => {
        const story = item();

        drag(story, [60, 0]);

        expect(story.node.style.transition).not.toBe('');

        point(story, 'pointerdown');
        point(story, 'pointermove', [40, 0]);
        // Past when the spring back would have tidied up after itself.
        await vi.advanceTimersByTimeAsync(400);

        expect(story.node.style.transition).toBe('');
        expect(story.node.style.zIndex).toBe('1');
    });

    it('buzzes under a finger each time it goes far enough, on a phone that can', () => {
        const buzz = vi.fn<(ms: number) => boolean>(() => true);
        Object.defineProperty(navigator, 'vibrate', { value: buzz, configurable: true });
        onTestFinished(() => {
            Reflect.deleteProperty(navigator, 'vibrate');
        });
        const story = item();
        const touch = (x: number): void => {
            const at = { clientX: 500 + x, clientY: 500, pointerType: 'touch' };
            story.node.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, ...at }));
        };

        point(story, 'pointerdown');
        touch(100);

        expect(buzz).not.toHaveBeenCalled();

        touch(120);
        touch(150);

        expect(buzz).toHaveBeenCalledExactlyOnceWith(10);

        touch(100);
        touch(120);

        expect(buzz).toHaveBeenCalledTimes(2);

        // A mouse is not felt.
        point(story, 'pointermove', [100, 0]);
        point(story, 'pointermove', [120, 0]);

        expect(buzz).toHaveBeenCalledTimes(2);
    });

    it('that the browser interrupts springs it back, however far it went', async () => {
        const story = item();

        point(story, 'pointerdown');
        point(story, 'pointermove', [200, 0]);
        point(story, 'pointercancel');
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.slides.at(-1)).toBeNull();
        expect(story.node.style.transform).toBe('');
        expect(story.swiped).toStrictEqual([]);
    });

    it('is not what scrolling is, though it turns sideways later', async () => {
        const story = item();

        drag(story, [5, 13], [200, 13]);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.slides).toStrictEqual([]);
        expect(story.swiped).toStrictEqual([]);
    });

    it.each([
        { name: 'one of its buttons', part: 'button', button: 0 },
        { name: 'the right mouse button', part: 'p', button: 2 },
    ])('does not start from $name', ({ part, button }) => {
        const story = item();

        point(story, 'pointerdown', [0, 0], part, button);
        point(story, 'pointermove', [200, 0]);

        expect(story.slides).toStrictEqual([]);
    });

    it('moves it only the way that means read, where that is all there is', async () => {
        const story = item({ onlyRead: true });

        drag(story, [-200, 0]);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.node.style.transform).toBe('');
        expect(story.swiped).toStrictEqual([]);

        drag(story, [200, 0]);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.swiped).toStrictEqual(['read']);
    });

    it('says where the item is, which what it is drawn in names, and a tab for one in nothing', async () => {
        const inTab = item();
        const leftOut = item();
        const within = document.createElement('div');
        within.setAttribute(PLACED, 'left out');
        document.body.append(within);
        within.append(leftOut.node);
        onTestFinished(() => {
            within.remove();
        });

        inTab.gesture.commit('read');
        leftOut.gesture.commit('skipped');
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(inTab.places).toStrictEqual(['tab']);
        expect(leftOut.places).toStrictEqual(['left out']);
    });

    it('brings it back when what it means could not be done, to be swiped again', async () => {
        const story = item({ isDone: false });

        drag(story, [200, 0]);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.slides.at(-1)).toBeNull();
        expect(story.node.style.transform).toBe('');
        expect(story.node.style.opacity).toBe('');

        drag(story, [-200, 0]);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.swiped).toStrictEqual(['read', 'skipped']);
    });

    it('does nothing more to one that is leaving', async () => {
        const story = item();

        story.gesture.commit('skipped');
        drag(story, [200, 0]);
        story.gesture.commit('read');
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.swiped).toStrictEqual(['skipped']);
    });

    it('does nothing once it has been stopped', () => {
        const story = item();
        story.stop();

        drag(story, [200, 0]);

        expect(story.slides).toStrictEqual([]);
        expect(open).not.toHaveBeenCalled();
    });
});

describe('swiping an item on a trackpad', () => {
    it.each<{ way: string; deltaX: number; state: ItemState }>([
        { way: 'right', deltaX: -60, state: 'read' },
        { way: 'left', deltaX: 60, state: 'skipped' },
    ])('adds up to the $way until it slides away as $state', async ({ deltaX, state }) => {
        const story = item();

        expect(wheel(story, deltaX)).toBe(false);
        expect(story.slides).toStrictEqual([{ state, strength: 60 / 110, past: false, moved: -deltaX }]);

        wheel(story, deltaX);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(story.swiped).toStrictEqual([state]);
    });

    it('springs it back once the fingers rest, and starts over', async () => {
        const story = item();

        wheel(story, -100);
        await vi.advanceTimersByTimeAsync(160);

        expect(story.node.style.transform).toBe('');
        expect(story.slides.at(-1)).toBeNull();

        wheel(story, -100);
        await vi.advanceTimersByTimeAsync(160);

        expect(story.swiped).toStrictEqual([]);
    });

    it('leaves scrolling to the browser', () => {
        const story = item();

        expect(wheel(story, 50, 50)).toBe(true);
        expect(story.slides).toStrictEqual([]);
    });

    it('does not remove a second item with the momentum of the first, however long it goes on', async () => {
        const first = item();
        const second = item();
        wheel(first, -120);

        // Ten more, 100 ms apart: twice as long as it is kept off without them.
        for (let count = 0; count < 10; count += 1) {
            await vi.advanceTimersByTimeAsync(100);
            wheel(second, -120);
        }

        expect(first.swiped).toStrictEqual(['read']);
        expect(second.slides).toStrictEqual([]);
        expect(second.swiped).toStrictEqual([]);

        await vi.advanceTimersByTimeAsync(250);
        wheel(second, -120);
        await vi.advanceTimersByTimeAsync(GONE_MS);

        expect(second.swiped).toStrictEqual(['read']);
    });

    it('springs one back when the pointer goes on to another', () => {
        const first = item();
        const second = item();

        wheel(first, -50);
        wheel(second, -50);

        expect(first.slides.at(-1)).toBeNull();
        expect(second.slides).toStrictEqual([{ state: 'read', strength: 50 / 110, past: false, moved: 50 }]);
    });
});

describe('clicking an item', () => {
    it('opens its link, though the pointer moved a little', () => {
        const story = item();

        drag(story, [8, 0]);

        expect(open).toHaveBeenCalledExactlyOnceWith(LINK, '_blank', 'noopener');
    });

    it.each(['a', 'button'])('leaves what is clicked to its own <%s>', (part) => {
        const story = item();

        click(story, part);

        expect(open).not.toHaveBeenCalled();
    });

    it('opens nothing when only its own links do', () => {
        const story = item({ link: null });

        click(story);

        expect(open).not.toHaveBeenCalled();
    });
});
