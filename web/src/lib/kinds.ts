import type { SourceKind } from '@news/shared';

/**
 * The kinds of source in the order of the reading view's tabs, each with what the user sees it called, what one story
 * of it is called where it is marked as that (Kind.svelte), and its tab's address.
 */
export const KINDS = [
    { kind: 'read', label: 'Articles', one: null, path: '/' },
    { kind: 'watch', label: 'Videos', one: 'Video', path: '/videos' },
    { kind: 'listen', label: 'Podcasts', one: 'Podcast', path: '/podcasts' },
] as const satisfies readonly { kind: SourceKind; label: string; one: string | null; path: string }[];
