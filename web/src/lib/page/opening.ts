// Where a link opens. An item opens in a tab of its own, except a podcast episode's page in Apple Podcasts on a Mac:
// a browser there shows Apple's web player, so the page hands the episode to the Podcasts app by its `podcasts:`
// address instead, in place, which leaves no empty tab behind. An iPad or iPhone opens the `https:` address in the
// app itself, and would ask first for a `podcasts:` one.

const APPLE_PODCASTS = 'https://podcasts.apple.com/';

/** What an `<a>` needs to open a link: where it goes, and in a tab of its own unless it goes to an app. */
export interface Opening {
    href: string;
    target: '_blank' | undefined;
}

/** Whether this is a computer without a touch screen: a Mac, where an iPad also says it is one. */
function isDesktop(): boolean {
    return typeof navigator !== 'undefined' && navigator.maxTouchPoints === 0;
}

/** How to open `link`. */
export function opening(link: string, desktop = isDesktop()): Opening {
    return desktop && link.startsWith(APPLE_PODCASTS)
        ? { href: `podcasts://${link.slice('https://'.length)}`, target: undefined }
        : { href: link, target: '_blank' };
}

/** Opens `link` as a click on its `<a>` would. */
export function openLink(link: string): void {
    const { href, target } = opening(link);
    if (target === undefined) {
        location.assign(href);
    } else {
        open(href, target, 'noopener');
    }
}
