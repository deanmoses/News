/**
 * What every response from this site carries, the app's files included, since every request comes through the Worker.
 * The crawler half asks: the page is one reader's and nobody's to index. The security half the browser enforces.
 */
export const SITE_HEADERS = {
    // Reaches what the app's meta tag cannot: JSON, and crawlers that skip the body.
    'x-robots-tag': 'noindex, nosnippet, noarchive, noai, noimageai',
    // No preload: joining the browsers' list is the one step here that cannot be undone on our own timetable. No
    // includeSubDomains either: the rest of the domain is not this project's to speak for.
    'strict-transport-security': 'max-age=31536000',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    // DENY: the app has no iframes, and nothing else has a reason to frame it.
    'x-frame-options': 'DENY',
} as const;
