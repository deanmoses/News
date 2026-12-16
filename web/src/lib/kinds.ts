import type { SourceKind } from '@news/shared';

/**
 * The kinds of source in the order of the reading view's tabs, each with what the reader sees it called and its tab's
 * address.
 */
export const KINDS = [
    { kind: 'read', label: 'Articles', path: '/' },
    { kind: 'watch', label: 'Videos', path: '/videos' },
    { kind: 'listen', label: 'Podcasts', path: '/podcasts' },
] as const satisfies readonly { kind: SourceKind; label: string; path: string }[];
