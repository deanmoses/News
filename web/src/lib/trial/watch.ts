import type { Trial } from '@news/shared';
import { loadTrial } from '#lib/reading-view/api.ts';

/** How often a trial that is scoring is asked about. */
const ASK_EVERY_MS = 5000;

/**
 * Asks how the trial `id` stands every few seconds for as long as it is scoring, and tells `ontold` each answer: the
 * trial, or `gone` once it is no longer the user's. So whoever shows a trial that is scoring notices by itself when it
 * ends. Nothing is asked once it has ended or nobody is logged in, or after what this answers is called.
 */
export function watchTrial(id: number, ontold: (trial: Trial | 'gone') => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isStopped = false;
    const ask = async (): Promise<void> => {
        let trial: Trial | null | undefined;
        try {
            trial = await loadTrial(id);
        } catch {
            // The network is not back yet, or the server failed: the next time will do.
            timer = setTimeout(() => void ask(), ASK_EVERY_MS);
            return;
        }
        if (isStopped || trial === null) {
            return;
        }
        ontold(trial ?? 'gone');
        if (trial?.state === 'scoring') {
            timer = setTimeout(() => void ask(), ASK_EVERY_MS);
        }
    };
    timer = setTimeout(() => void ask(), ASK_EVERY_MS);
    return () => {
        isStopped = true;
        clearTimeout(timer);
    };
}
