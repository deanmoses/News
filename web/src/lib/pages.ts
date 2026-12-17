/** The pages behind the reading view, in the order of the menu that leads to them. */
export const PAGES = [
    { href: '/what-we-read', label: "What We're Reading", icon: 'book' },
    { href: '/people', label: 'People', icon: 'people' },
    { href: '/sources', label: 'Sources', icon: 'sources' },
    { href: '/prefs', label: 'Preferences', icon: 'prefs' },
    { href: '/assistant', label: 'Assistant', icon: 'assistant' },
    { href: '/status', label: 'Status', icon: 'status' },
    { href: '/help', label: 'Help', icon: 'help' },
] as const;

/** The address of one of them. */
export type PageHref = (typeof PAGES)[number]['href'];
