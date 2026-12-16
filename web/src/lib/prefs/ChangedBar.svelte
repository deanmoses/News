<!--
  @component

  The bar along the foot of the preferences page once something was changed: a way to undo a removal, and a button that has
  the articles the user already has scored again, which no change does by itself since it takes a while and costs money
-->
<script lang="ts">
    import { API, RESCORE_COUNT } from '@news/shared';
    import { errorText, getJson, ok, post } from '#lib/http.ts';
    import Button from '#lib/ui/Button.svelte';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import { changed } from './changed.svelte.ts';

    /** About how many articles are scored in a minute. */
    const A_MINUTE = 60;

    let progress = $state<'idle' | 'starting' | 'started'>('idle');
    let refusal = $state<string | null>(null);
    /** Whether a removal is being undone. */
    let isUndoing = $state(false);
    /** What scoring them again would take. Nothing is offered when it cannot be told, or there is nothing to score. */
    let cost = $derived(changed.isBehind ? askCost() : null);

    async function askCost(): Promise<{ items: number; cents: number } | null> {
        try {
            const answer = await getJson(`${API.rescore}?scope=readingView`, RESCORE_COUNT);
            return answer === null || answer.items === 0 ? null : answer;
        } catch {
            return null;
        }
    }

    function minutes(items: number): string {
        const count = Math.ceil(items / A_MINUTE);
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
    {#await cost}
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
                            New articles will follow your changes.
                            <Meta block>
                                Updating the ones you have takes about {minutes(known.items)} and costs {known.cents}¢.
                            </Meta>
                        </span>
                        <Button disabled={progress === 'starting'} look="primary" onclick={() => void update()}>
                            Update the articles I have now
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
            Your articles are being updated. <InlineLink href="/status">See how it is going</InlineLink>.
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
