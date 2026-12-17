import { type Dislike, type Like, type Source, titleOf } from '@news/shared';
import type { ScoringPreferences } from '../pipeline/prompt.ts';

/** The settings the scorer is told of. Their rows need no id, so that lists which are only proposed can be given. */
export interface Scorable {
    sources: readonly Pick<Source, 'name' | 'section' | 'kind' | 'priority'>[];
    about: string | null;
    likes: readonly Omit<Like, 'id'>[];
    dislikes: readonly Omit<Dislike, 'id'>[];
}

/**
 * The part of the settings the scorer is told, as the scoring prompt takes it. The prompt says a priority once for a
 * title and kind; should a rename have left two on one, the feed added first has it.
 */
export function scoringPreferences(settings: Scorable): ScoringPreferences {
    const priorities = new Map<string, ScoringPreferences['sourcePriorities'][number]>();
    for (const { priority, ...feed } of settings.sources) {
        const source = titleOf(feed);
        const key = `${feed.kind} ${source}`;
        if (priority !== 'normal' && !priorities.has(key)) {
            priorities.set(key, { source, kind: feed.kind, priority });
        }
    }
    return {
        // Left out when there is none, so that what a user without one is told is what earlier versions hold.
        ...(settings.about === null ? {} : { about: settings.about }),
        sourcePriorities: [...priorities.values()],
        likes: settings.likes.map((row) => ({
            name: row.name,
            description: row.description,
            endsOn: row.endsOn ?? undefined,
            kinds: row.kinds ?? undefined,
        })),
        dislikes: settings.dislikes.map(({ name, description, kinds }) => ({
            name,
            description,
            kinds: kinds ?? undefined,
        })),
    };
}
