import { API, type AddSourceBody, SOURCE, type SharedSource, type Source, type SourcePriority } from '@news/shared';
import * as valibot from 'valibot';
import { errorText, okJson, send } from '#lib/http.ts';
import { newcomer } from '#lib/newcomer.svelte.ts';

/**
 * What the user has done to the sources on a page since it was opened, laid over what the server answered then. A source
 * so stays where it is in its list, and the change can be seen and undone. Each is kept by the address of its feed, since one that
 * was found has no id until it is followed.
 */
export class SourceChanges {
    /** The id of each that was new here, once the user has followed it. */
    readonly #ids = $state<Record<string, number>>({});
    /** Whether the user follows each source they have followed or stopped since. */
    readonly #follows = $state<Record<string, boolean>>({});
    /** The priority of each they have given one since. */
    readonly #priorities = $state<Record<string, SourcePriority>>({});
    #saving = $state<string | null>(null);
    #refusal = $state<{ feedUrl: string; text: string } | null>(null);

    /** Whether the user has followed something since, and follows it still. */
    get hasFollowed(): boolean {
        return Object.values(this.#follows).includes(true);
    }

    /** The source with what the user has done since. */
    asNow(source: SharedSource): SharedSource {
        const { feedUrl } = source;
        return {
            ...source,
            id: source.id ?? this.#ids[feedUrl] ?? null,
            following: this.#follows[feedUrl] ?? source.following,
            priority: this.#priorities[feedUrl] ?? source.priority,
        };
    }

    /** Whether the user has followed or stopped the source since. */
    isTouched({ feedUrl }: SharedSource): boolean {
        return this.#follows[feedUrl] !== undefined;
    }

    /** Whether a change to the source is on its way to the server. */
    isSaving({ feedUrl }: SharedSource): boolean {
        return this.#saving === feedUrl;
    }

    /** Why the last change to the source was not made; null when it was. */
    refusalOf({ feedUrl }: SharedSource): string | null {
        return this.#refusal?.feedUrl === feedUrl ? this.#refusal.text : null;
    }

    /** Takes in a source as the server has it now. */
    take({ id, feedUrl, active, priority }: Source): void {
        this.#ids[feedUrl] = id;
        this.#follows[feedUrl] = active;
        this.#priorities[feedUrl] = priority;
        if (active) {
            newcomer.follow();
        }
    }

    /**
     * Follows a source or stops.
     *
     * @param add - What adds it, for one that was found and may be new here.
     */
    async follow(source: SharedSource, wanted: boolean, add?: AddSourceBody): Promise<void> {
        const { id } = this.asNow(source);
        await (id === null
            ? this.#change(source, 'POST', '', add)
            : this.#change(source, wanted ? 'PUT' : 'DELETE', `/${String(id)}/following`, {}));
    }

    async prioritize(source: SharedSource, priority: SourcePriority): Promise<void> {
        const path = `/${String(this.asNow(source).id)}/priority`;
        await (priority === 'normal'
            ? this.#change(source, 'DELETE', path, {})
            : this.#change(source, 'PUT', path, { priority }));
    }

    /** Asks the server for a change to a source, which it answers with the source as it then is. */
    async #change({ feedUrl }: SharedSource, method: 'POST' | 'PUT' | 'DELETE', path: string, body?: object) {
        this.#saving = feedUrl;
        this.#refusal = null;
        try {
            const answer = await okJson(await send(method, `${API.settingsSources}${path}`, body));
            this.take(valibot.parse(SOURCE, answer));
        } catch (error) {
            this.#refusal = { feedUrl, text: errorText(error) };
        }
        this.#saving = null;
    }
}
