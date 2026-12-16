declare global {
    namespace App {
        /** What a step of the browser's history remembers of the reading view, beside its address. */
        interface PageState {
            /**
             * Whether this step is the search opened from elsewhere in the reading view: the browser's Back is then the
             * way out of it.
             */
            isStep?: boolean;
        }
    }
}

export {};
