import type { Example, Exclusion, Interest, Source, StyleRule } from '@news/shared';
import type { ScoringPreferences } from '../pipeline/prompt.ts';

/** The settings the scorer is told of. Their rows need no id, so that lists which are only proposed can be given. */
export interface Scorable {
    sources: readonly Pick<Source, 'name' | 'stance' | 'stanceNote'>[];
    about: string | null;
    interests: readonly Omit<Interest, 'id'>[];
    exclusions: readonly Omit<Exclusion, 'id'>[];
    styleRules: readonly Omit<StyleRule, 'id'>[];
    examples: readonly Omit<Example, 'id' | 'itemId'>[];
}

/**
 * The part of the settings the scorer is told, as the scoring prompt takes it. The prompt says a stance once per
 * name; should a rename have left two on one name, the feed added first has it.
 */
export function scoringPreferences(settings: Scorable): ScoringPreferences {
    const stances = new Map<string, ScoringPreferences['sourceStances'][number]>();
    for (const { name, stance, stanceNote } of settings.sources) {
        if (stance !== 'normal' && !stances.has(name)) {
            stances.set(name, { source: name, stance, note: stanceNote ?? undefined });
        }
    }
    return {
        // Left out when there is none, so that what a reader without one is told is what earlier versions hold.
        ...(settings.about === null ? {} : { about: settings.about }),
        sourceStances: [...stances.values()],
        interests: settings.interests.map((row) => ({
            name: row.name,
            description: row.description,
            strength: row.strength,
            endsOn: row.endsOn ?? undefined,
            itemCap: row.itemCap ?? undefined,
            kinds: row.kinds ?? undefined,
        })),
        exclusions: settings.exclusions.map(({ name, description, kinds }) => ({
            name,
            description,
            kinds: kinds ?? undefined,
        })),
        styleRules: settings.styleRules.map(({ body }) => body),
        examples: settings.examples.map(({ title, verdict, note }) => ({ title, verdict, note: note ?? undefined })),
    };
}
