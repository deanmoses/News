declare global {
    namespace App {
        /** What a step of the browser's history remembers of the reading view, beside its address. */
        interface PageState {
            /**
             * Whether the reading view made this step on top of another of its own, as when the reader leaves the
             * articles for another tab or opens the search: the browser's Back is then the way out of it.
             */
            isStep?: boolean;
        }
    }
}

export {};
