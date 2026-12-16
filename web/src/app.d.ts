declare global {
    interface Window {
        /** The request for the reading view that `app.html` made as the page arrived, when it did. */
        readonly askedEarly?: Promise<Response>;
    }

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
