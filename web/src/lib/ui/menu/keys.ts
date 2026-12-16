/** Which of a menu's `count` items a key goes to from the one at `at`, which is -1 for none; null for any other key. */
export function itemAfter(key: string, at: number, count: number): number | null {
    if (count === 0) {
        return null;
    }
    switch (key) {
        case 'ArrowDown': {
            return (at + 1) % count;
        }
        case 'ArrowUp': {
            return (at <= 0 ? count : at) - 1;
        }
        case 'Home': {
            return 0;
        }
        case 'End': {
            return count - 1;
        }
        default: {
            return null;
        }
    }
}

/**
 * Has the arrow keys, Home and End go between the items of the menu in `node`, which holds its button and its popover.
 * On the button of a closed menu, an arrow opens it. Tab, Escape and Enter are the browser's own. Answers a function that
 * stops it.
 */
export function menuKeys(node: HTMLElement): () => void {
    function onKeyDown(event: KeyboardEvent): void {
        const popover = node.querySelector<HTMLElement>('[popover]');
        if (popover === null || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
            return;
        }
        const isOpen = popover.matches(':popover-open');
        if (!isOpen && !event.key.startsWith('Arrow')) {
            return;
        }
        const items = [...popover.querySelectorAll<HTMLElement>('li > :is(a, button)')];
        const next = itemAfter(
            event.key,
            items.findIndex((item) => item === document.activeElement),
            items.length,
        );
        if (next === null) {
            return;
        }
        // Else the page under the menu scrolls.
        event.preventDefault();
        if (!isOpen) {
            popover.showPopover();
        }
        items[next]?.focus();
    }

    node.addEventListener('keydown', onKeyDown);
    return () => {
        node.removeEventListener('keydown', onKeyDown);
    };
}
