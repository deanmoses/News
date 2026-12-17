import { onMount } from 'svelte';
import { beforeEach, vi } from 'vitest';
import { newcomer } from '#lib/newcomer.svelte.ts';
import { changed } from '#lib/prefs/changed.svelte.ts';
import { forget, page, visit } from './pages.ts';

// What every page test stands in for: SvelteKit's own modules, and what the stand-in for a browser lacks.

// It keeps no times.
vi.mock(import('#lib/reading-view/loadTime.ts'), () => ({ reportLoadTime: vi.fn<() => void>() }));
vi.mock(import('$app/state'), () => ({ page }) as object);
// Arriving at a page is a navigation too, which the reading view learns what to search for from.
vi.mock(
    import('$app/navigation'),
    () =>
        ({
            afterNavigate: (callback: (navigation: object) => void) => {
                onMount(() => {
                    callback({ type: 'enter', to: { url: page.url } });
                });
            },
            goto: vi.fn<() => Promise<void>>(),
            refreshAll: vi.fn<() => Promise<void>>(),
        }) as object,
);

beforeEach(() => {
    visit('/');
    forget();
    vi.clearAllMocks();
    // What the app keeps from one page to the next.
    newcomer.arrive();
    changed.update();
    // Taking a page down cancels what is still fading on it, which happy-dom, unlike a browser, reports as an error.
    vi.spyOn(Animation.prototype, 'cancel').mockReturnValue();
});
