<!--
  @component

  The bar along the foot of the preferences page once something was changed: a way to undo a removal, and a button that has
  the stories the user already has scored again, which no change does by itself since it takes a while and costs money.
  It says how long, and not the cost, which is Moses's alone and would read to anyone else as a charge
-->
<script lang="ts">
    import { API, RESCORE_COUNT } from '@news/shared';
    import { errorText, getJson, ok, post } from '#lib/http.ts';
    import Button from '#lib/ui/Button.svelte';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import { changed } from './changed.svelte.ts';

    /**
     * About how many stories are scored in a minute. The one large run on record, on 16 December 2026, scored 927 in 442
     * seconds, fetching and grouping included, which is 126.
     */
    const A_MINUTE = 120;

    let progress = $state<'idle' | 'starting' | 'started'>('idle');
    let refusal = $state<string | null>(null);
    /** Whether a removal is being undone. */
    let isUndoing = $state(false);
    /** How many stories there are to score again. Nothing is offered when it cannot be told, or there are none. */
    let toScore = $derived(changed.isBehind ? askCount() : null);

    async function askCount(): Promise<{ items: number } | null> {
        try {
            const answer = await getJson(`${API.rescore}?scope=readingView`, RESCORE_COUNT);
            return answer === null || answer.items === 0 ? null : answer;
        } catch {
            return null;
        }
    }

    /** How long scoring `items` takes, no more exactly than it is known: to the nearest five minutes from ten on. */
    function minutes(items: number): string {
        const exact = items / A_MINUTE;
        const count = exact < 10 ? Math.ceil(exact) : Math.round(exact / 5) * 5;
        return count === 1 ? 'a minute' : `${String(count)} minutes`;
    }

    async function update(): Promise<void> {
        progress = 'starting';
        refusal = null;
        try {
            await ok(await post(API.runs, { rescore: 'readingView' }));
            changed.update();
            progress = 'started';
        } catch (error) {
            refusal = errorText(error);
            progress = 'idle';
        }
    }

    async function undo(): Promise<void> {
        isUndoing = true;
        await changed.removed?.undo();
        isUndoing = false;
    }
</script>

{#snippet removed()}
    {#if changed.removed !== null}
        <div class="line" role="status">
            <span>Removed “{changed.removed.name}”.</span>
            <Button disabled={isUndoing} onclick={() => void undo()}>Undo</Button>
        </div>
    {/if}
{/snippet}

{#if changed.isBehind}
    {#await toScore}
        {#if changed.removed !== null}<aside class={{ floating: !changed.isEditing }} aria-label="Changes">
                {@render removed()}
            </aside>{/if}
    {:then known}
        {#if changed.removed !== null || known}
            <aside class={{ floating: !changed.isEditing }} aria-label="Changes">
                {@render removed()}
                {#if known}
                    <div class="line">
                        <span>
                            New stories will follow your changes.
                            <Meta block>
                                Updating existing stories takes about {minutes(known.items)}.
                            </Meta>
                        </span>
                        <Button disabled={progress === 'starting'} look="primary" onclick={() => void update()}>
                            Update existing stories
                        </Button>
                    </div>
                {/if}
                {#if refusal !== null}<Note bad>{refusal}</Note>{/if}
            </aside>
        {/if}
    {/await}
{:else if progress === 'started'}
    <aside class={{ floating: !changed.isEditing }} aria-label="Changes">
        <p role="status">
            Your stories are being updated. <InlineLink href="/status">See how it is going</InlineLink>.
        </p>
    </aside>
{/if}

<style>
    aside {
        display: grid;
        gap: 12px;
        padding: 14px 18px;
        border: 1px solid var(--line);
        border-radius: var(--radius-l);
        background: var(--card);
        font-size: var(--fs-text);
    }

    /* In reach however long the lists are, but not over the buttons of a form. */
    .floating {
        position: sticky;
        bottom: calc(12px + env(safe-area-inset-bottom));
        box-shadow: 0 6px 24px rgb(0 0 0 / 20%);
    }

    .line {
        display: flex;
        flex-wrap: wrap;
        gap: 10px 16px;
        align-items: center;
        justify-content: space-between;
        overflow-wrap: anywhere;
    }

    .line > span {
        flex: 1 1 220px;
    }
</style>
