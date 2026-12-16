import { loadSources } from '#lib/sources.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async () => loadSources(false);
