import type { SourceKind } from '@news/shared';

/** The kinds of source in the order of the reading view's tabs, each with what the reader sees it called. */
export const KINDS = [
    { kind: 'read', label: 'Articles' },
    { kind: 'watch', label: 'Videos' },
    { kind: 'listen', label: 'Podcasts' },
] as const satisfies readonly { kind: SourceKind; label: string }[];
