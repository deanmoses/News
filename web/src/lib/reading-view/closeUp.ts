/** How long the items under a gap take to close it: as long as an item that nothing threw takes to slide away. */
const CLOSE_MS = 180;

/**
 * Makes what is left in `node` slide into place when one of its children goes or comes, where it would otherwise
 * jump: the rows under an item the user swiped away close the gap it left. Only up and down, and only `node`'s own
 * children; a child that has just arrived is simply there. Nothing moves for a user who has asked their device for
 * less motion.
 *
 * The slide is added to whatever else moves the child, so one that is being swiped, or is still sliding from the last
 * gap, carries on from where it is. Answers a function that stops it.
 */
export function closeUp(node: HTMLElement): () => void {
    const still = matchMedia('(prefers-reduced-motion: reduce)');

    /** How far down `node` each child is laid out, whatever is sliding it about. */
    function measure(): Map<Element, number | null> {
        return new Map(
            [...node.children].map((child): [Element, number | null] => {
                // One that is not shown has no place to slide from or to.
                if (!(child instanceof HTMLElement) || child.offsetParent === null) {
                    return [child, null];
                }
                return [child, child.offsetParent === node ? child.offsetTop : child.offsetTop - node.offsetTop];
            }),
        );
    }

    let tops = measure();

    const changed = new MutationObserver(() => {
        const next = measure();
        for (const [child, top] of next) {
            const by = (tops.get(child) ?? top ?? 0) - (top ?? 0);
            // Further than a screen is no gap closing: the list was replaced, and its items would fly across it.
            if (top !== null && by !== 0 && Math.abs(by) <= innerHeight && !still.matches) {
                child.animate([{ transform: `translateY(${String(by)}px)` }, { transform: 'translateY(0)' }], {
                    duration: CLOSE_MS,
                    easing: 'ease-out',
                    composite: 'add',
                });
            }
        }
        tops = next;
    });
    changed.observe(node, { childList: true });

    // Whatever else moves the children changes the height of `node`: a fold opening, an image arriving, the window.
    const resized = new ResizeObserver(() => {
        tops = measure();
    });
    resized.observe(node);

    return () => {
        changed.disconnect();
        resized.disconnect();
    };
}
