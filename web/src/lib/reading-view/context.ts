import { createContext } from 'svelte';
import type { Reading } from './reading.svelte.ts';

/**
 * The one `Reading` that the tabs and the search share. The layout over them makes it, so going between them fetches
 * nothing, and what is closed in one is gone from them all.
 */
export const [getReading, setReading] = createContext<Reading>();
