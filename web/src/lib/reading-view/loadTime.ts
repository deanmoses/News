import { API, type LoadTime } from '@news/shared';

/** Calls `then` once the browser has put on screen what is drawn now: the frame after next begins when it has. */
function afterPaint(then: () => void): void {
    requestAnimationFrame(() => {
        requestAnimationFrame(then);
    });
}

/** When each part of loading the page was over, the stories having just shown; null when the browser did not keep it. */
function measured(): LoadTime | null {
    const [page] = performance.getEntriesByType('navigation');
    const stories = performance
        .getEntriesByType('resource')
        .find(({ name }) => new URL(name).pathname === API.readingView);
    if (!(page instanceof PerformanceNavigationTiming) || !(stories instanceof PerformanceResourceTiming)) {
        return null;
    }
    return {
        how: page.type,
        page: page.responseEnd,
        asked: stories.startTime,
        answered: stories.responseEnd,
        server: stories.serverTiming[0]?.duration ?? null,
        shown: performance.now(),
    };
}

/**
 * Tells the Worker how long the reading view took to show, for its log. Call it when a page load has just drawn it, and
 * not when the user came to it from another page of the app. One loaded in a tab out of sight is left out, since a
 * browser puts off drawing that.
 */
export function reportLoadTime(): void {
    if (document.visibilityState === 'hidden') {
        return;
    }
    afterPaint(() => {
        const time = measured();
        if (time !== null) {
            navigator.sendBeacon(API.loadTime, JSON.stringify(time));
        }
    });
}
