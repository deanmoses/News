import { untrack } from 'svelte';

/** Something the user removed, and what puts it back. */
interface Removed {
    name: string;
    undo: () => Promise<void>;
}

/**
 * What the user has changed of their preferences since the app was loaded: whether the articles they have were scored
 * without it, and what they last removed. It outlives the page, so that going to look at something else loses neither.
 */
class Changed {
    #isBehind = $state(false);
    #removed = $state.raw<Removed | null>(null);
    #forms = $state(0);

    /** Whether the articles the user has still go by what the preferences were. */
    get isBehind(): boolean {
        return this.#isBehind;
    }

    /** What was last removed, until something else is changed. */
    get removed(): Removed | null {
        return this.#removed;
    }

    /** Whether a form is open, so that the user is not done. */
    get isEditing(): boolean {
        return this.#forms > 0;
    }

    /** A form is open, until what this answers is called. For an attachment on the form. */
    readonly editing = (): (() => void) => {
        this.#forms = untrack(() => this.#forms) + 1;
        return () => {
            this.#forms -= 1;
        };
    };

    /** The preferences were changed, by a removal when `removed` is given. */
    record(removed: Removed | null = null): void {
        this.#isBehind = true;
        this.#removed = removed;
    }

    /** The articles the user has are being scored again. */
    update(): void {
        this.#isBehind = false;
        this.#removed = null;
    }
}

export const changed = new Changed();
