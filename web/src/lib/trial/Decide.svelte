<!--
  @component

  The two ways out of a trial that is ready, on its own page: Reject and Accept. Once one is chosen, what is being done
  takes their place until it is done, and both are offered again if it could not be
-->
<script lang="ts">
    import { errorText } from '#lib/http.ts';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import Note from '#lib/ui/Note.svelte';

    interface Props {
        /** Accepts the trial, or throws why it was not. */
        onaccept: () => Promise<void>;
        /** Rejects the trial, or throws why it was not. */
        onreject: () => Promise<void>;
    }

    let { onaccept, onreject }: Props = $props();

    /** What is said while the server does what the user chose. */
    const DOING = { accept: 'Saving your new preferences…', reject: 'Discarding the trial…' } as const;

    let doing = $state<keyof typeof DOING | null>(null);
    let problem = $state<string | null>(null);

    async function leave(how: keyof typeof DOING): Promise<void> {
        doing = how;
        problem = null;
        try {
            await (how === 'accept' ? onaccept() : onreject());
        } catch (error) {
            problem = errorText(error);
            doing = null;
        }
    }
</script>

<div>
    {#if problem !== null}<Note bad>{problem}</Note>{/if}
    {#if doing === null}
        <Button onclick={() => void leave('reject')}>
            <span class="no"><Icon name="reject" size={16} /></span>
            Reject
        </Button>
        <Button look="primary" onclick={() => void leave('accept')}>
            <Icon name="accept" size={16} />
            Accept
        </Button>
    {:else}
        <p role="status">{DOING[doing]}</p>
    {/if}
</div>

<style>
    div {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        justify-content: flex-end;

        /* A button's height, so that nothing under it moves when the buttons give way to what is being done. */
        min-height: calc(1lh + 14px);
    }

    p {
        font-weight: 600;
    }

    /* Red is what it is on an item's own button. */
    .no {
        color: var(--no);
    }
</style>
