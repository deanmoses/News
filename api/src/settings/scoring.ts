import { type Dislike, type Like, type Source, titleOf } from '@news/shared';
import type { ScoringPreferences } from '../pipeline/prompt.ts';

/** The settings the scorer is told of. Their rows need no id, so that lists which are only proposed can be given. */
export interface Scorable {
    sources: readonly Pick<Source, 'name' | 'section' | 'kind' | 'priority'>[];
    about: string | null;
    likes: readonly Omit<Like, 'id'>[];
    dislikes: readonly Omit<Dislike, 'id'>[];
}

/** The part of the settings the scorer is told, as the scoring prompt takes it. */
export function scoringPreferences(settings: Scorable): ScoringPreferences {
    return {
        // Left out when there is none, so that what a user without one is told is what earlier versions hold.
        ...(settings.about === null ? {} : { about: settings.about }),
        sourcePriorities: settings.sources.flatMap(({ kind, priority, ...feed }) =>
            priority === 'normal' ? [] : [{ source: titleOf(feed), kind, priority }],
        ),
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
