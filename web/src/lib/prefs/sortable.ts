// Dragging the rows of a list into another order, by a handle in each. The rows move by transforms alone while it lasts,
// and the list's owner puts them in their new order when it ends.

/** Where a row is laid out. */
export interface Box {
    top: number;
    height: number;
}

/** How near the top or bottom of the window, in pixels, a drag scrolls the page, and by how much a frame. */
const EDGE_PX = 70;
const SCROLL_PX = 9;

/**
 * The place in the list of the row at `from` once it is dragged `by` pixels down: it changes places with each row whose
 * middle its leading edge has passed. It goes by where the rows were as the drag began, so that it never flickers.
 */
export function landing(boxes: readonly Box[], from: number, by: number): number {
    const held = boxes[from];
    if (held === undefined) {
        return from;
    }
    const top = held.top + by;
    const bottom = top + held.height;
    const middle = (box: Box): number => box.top + box.height / 2;
    const above = boxes.findIndex((box, index) => index < from && top < middle(box));
    return above === -1
        ? Math.max(
              from,
              boxes.findLastIndex((box) => bottom > middle(box)),
          )
        : above;
}

/** Which way the row at `index` makes room for one dragged from `from` to `to`: 1 for down, -1 for up, 0 for neither. */
function shift(index: number, from: number, to: number): number {
    return Number(index < from && index >= to) - Number(index > from && index <= to);
}

/** `rows` with the one at `from` moved to `to`. */
export function moved<Entry>(rows: readonly Entry[], from: number, to: number): Entry[] {
    const others = rows.filter((_row, index) => index !== from);
    return [...others.slice(0, to), ...rows.slice(from, from + 1), ...others.slice(to)];
}

/**
 * Lets the children of a list be dragged by whatever in them has `data-handle`, and calls `onmove` with a row's old place
 * and its new one when it is let go in another. Escape puts it back. It is for a pointer alone: give the user another way
 * to do the same.
 */
export function sortable(onmove: (from: number, to: number) => void): (list: HTMLElement) => () => void {
    return (list) => {
        const stop = new AbortController();
        let dragging: AbortController | null = null;

        function grab(event: PointerEvent): void {
            const handle = event.target instanceof Element ? event.target.closest('[data-handle]') : null;
            const rows = [...list.children].filter((child) => child instanceof HTMLElement);
            const from = rows.findIndex((child) => handle !== null && child.contains(handle));
            const row = rows[from];
            if (row === undefined || event.button !== 0 || dragging !== null) {
                return;
            }
            // Else the browser selects the text that the pointer passes over.
            event.preventDefault();
            const boxes = rows.map((child) => ({ top: child.offsetTop, height: child.offsetHeight }));
            const start = event.clientY + scrollY;
            let at = event.clientY;
            let to = from;
            let frame = 0;
            const drag = new AbortController();
            dragging = drag;

            const place = (): void => {
                const by = at + scrollY - start;
                to = landing(boxes, from, by);
                for (const [index, child] of rows.entries()) {
                    child.style.transform = `translateY(${String(index === from ? by : shift(index, from, to) * row.offsetHeight)}px)`;
                }
            };
            const scroll = (): void => {
                const way = Number(at > innerHeight - EDGE_PX) - Number(at < EDGE_PX);
                if (way !== 0) {
                    scrollBy(0, way * SCROLL_PX);
                    place();
                }
                frame = requestAnimationFrame(scroll);
            };
            drag.signal.addEventListener('abort', () => {
                cancelAnimationFrame(frame);
                dragging = null;
                for (const child of rows) {
                    child.removeAttribute('style');
                }
            });
            const during = { signal: drag.signal };
            addEventListener(
                'pointermove',
                (move) => {
                    at = move.clientY;
                    place();
                },
                during,
            );
            addEventListener(
                'pointerup',
                () => {
                    drag.abort();
                    if (to !== from) {
                        onmove(from, to);
                    }
                },
                during,
            );
            addEventListener(
                'pointercancel',
                () => {
                    drag.abort();
                },
                during,
            );
            addEventListener(
                'keydown',
                ({ key }) => {
                    if (key === 'Escape') {
                        drag.abort();
                    }
                },
                during,
            );

            for (const child of rows) {
                child.style.transition = child === row ? '' : 'transform 120ms';
            }
            Object.assign(row.style, { position: 'relative', zIndex: '1', background: 'var(--tile)' });
            frame = requestAnimationFrame(scroll);
        }

        list.addEventListener('pointerdown', grab, { signal: stop.signal });
        return () => {
            stop.abort();
            dragging?.abort();
        };
    };
}
