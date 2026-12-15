import type { Example, Exclusion, Interest, Source, StyleRule } from '@news/shared';
import type { ScoringPreferences } from '../pipeline/prompt.ts';

/** The settings the scorer is told of. Their rows need no id, so that lists which are only proposed can be given. */
export interface Scorable {
    sources: readonly Pick<Source, 'name' | 'stance' | 'stanceNote'>[];
    interests: readonly Omit<Interest, 'id'>[];
    exclusions: readonly Omit<Exclusion, 'id'>[];
    styleRules: readonly Omit<StyleRule, 'id'>[];
    examples: readonly Omit<Example, 'id' | 'itemId'>[];
}

/**
 * The part of the settings the scorer is told, as the scoring prompt takes it. A stance is the same on every feed of a
 * name, and the prompt says it once.
 */
export function scoringPreferences(settings: Scorable): ScoringPreferences {
    const stances = new Map(
        settings.sources
            .filter(({ stance }) => stance !== 'normal')
            .map(({ name, stance, stanceNote }) => [name, { source: name, stance, note: stanceNote ?? undefined }]),
    );
    return {
        sourceStances: [...stances.values()],
        interests: settings.interests.map((row) => ({
            name: row.name,
            description: row.description,
            strength: row.strength,
            endsOn: row.endsOn ?? undefined,
            pageCap: row.pageCap ?? undefined,
        })),
        exclusions: settings.exclusions.map(({ name, description }) => ({ name, description })),
        styleRules: settings.styleRules.map(({ body }) => body),
        examples: settings.examples.map(({ title, verdict, note }) => ({ title, verdict, note: note ?? undefined })),
    };
}
