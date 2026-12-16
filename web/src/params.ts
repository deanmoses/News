import type { SourceKind } from '@news/shared';
import { defineParams } from '@sveltejs/kit/params';
import { KINDS } from '#lib/kinds.ts';

/** What the parts of an address that vary may be, each as the page is given it. */
export const params = defineParams({
    /** A tab's own part of its address, as its kind. The articles have none: they are at `/`. */
    tab: (part): SourceKind | undefined => KINDS.find(({ path }) => path !== '/' && path === `/${part}`)?.kind,
});
