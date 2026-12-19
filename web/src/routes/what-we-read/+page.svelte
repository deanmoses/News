<!--
  @component

  What We're Reading: everything anyone here has marked `read`, the latest first, and who read it. It is about the
  people, not a list to get through, so nothing leaves it: an item the user says they have read too slides back, with their name on it
-->
<script lang="ts">
    import { type ItemState, type Place as Where, type SharedRead, TAUGHT_AFTER, type TaughtAct } from '@news/shared';
    import { errorText } from '#lib/http.ts';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import Also from '#lib/reading-view/Also.svelte';
    import { loadWhatWeRead, markItems, unmarkItems } from '#lib/reading-view/api.ts';
    import Headline from '#lib/reading-view/Headline.svelte';
    import PictureRow from '#lib/reading-view/PictureRow.svelte';
    import Place from '#lib/reading-view/Place.svelte';
    import ReadBy from '#lib/reading-view/ReadBy.svelte';
    import SourceLine from '#lib/reading-view/SourceLine.svelte';
    import Swipe from '#lib/reading-view/Swipe.svelte';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import Note from '#lib/ui/Note.svelte';
    import { CLOSING, DID } from '#lib/wording.ts';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
    /** The parts fetched since the first, as the Worker answered them. */
    let later = $state.raw<PageProps['data'][]>([]);
    /** Whether the user has read each item they have said so of here, or taken that back. */
    const changed = $state<Record<string, boolean>>({});
    let parts = $derived([data, ...later]);
    let next = $derived(parts.at(-1)?.next ?? null);
    /** What others read meanwhile moves the rest along, so that a part can begin with what the last one ended with. */
    let items = $derived([
        ...new Map(parts.flatMap((part) => part.items).map((item) => [item.id, item] as const)).values(),
    ]);
    let loading = $state(false);
    /** What could not be done, and to which item; null for the rest of the list. */
    let refusal = $state<{ id: string | null; text: string } | null>(null);

    async function more(from: number): Promise<void> {
        loading = true;
        refusal = null;
        try {
            const part = await loadWhatWeRead(from);
            if (part === null) {
                location.assign('/login');
                return;
            }
            later = [...later, part];
        } catch (error) {
            refusal = { id: null, text: errorText(error) };
        }
        loading = false;
    }

    /** How many times the user has said so of an item here, and taken it back, since the page loaded. */
    const done = $state({ read: 0, retract: 0 });

    /** Whether the user is still told what saying they read an item means, and what taking that back does. */
    function teaching(act: TaughtAct): boolean {
        return (act === 'read' || act === 'retract') && data.timesDone[act] + done[act] < TAUGHT_AFTER;
    }

    /** Says that the user has read an item, or takes it back. Answers false either way, so that the item slides back. */
    async function setRead({ id, ids }: SharedRead, read: boolean, place: Where): Promise<false> {
        refusal = null;
        try {
            await (read ? markItems(ids, 'read', place) : unmarkItems(ids, 'retract'));
            changed[id] = read;
            done[read ? 'read' : 'retract'] += 1;
        } catch (error) {
            refusal = { id, text: errorText(error) };
        }
        return false;
    }
</script>

<svelte:head><title>What We're Reading</title></svelte:head>

<MaintenancePage current="/what-we-read">
    {#snippet intro()}
        Stories people <Icon name={CLOSING.read.icon} inline size={15} /> {CLOSING.read.label.toLowerCase()}.
    {/snippet}

    {#if items.length === 0}
        <Note>Nobody has {DID} anything yet.</Note>
    {/if}
    <Place place="what we read">
        {#each items as item (item.id)}
            {@const you = changed[item.id] ?? item.youRead}
            <PictureRow id={item.id} image={item.image} link={item.link} tab={item.tab}>
                <SourceLine icon={item.icon} publishedOn={item.publishedOn} source={item.source} />
                <div class="headline"><Headline id={item.id} level={3} link={item.link} title={item.title} /></div>
                <Also versions={item.also} />
                <ReadBy usernames={item.readBy} {you} />
                {#if refusal?.id === item.id}<Note bad>{refusal.text}</Note>{/if}
                {#snippet swipe()}
                    <Swipe
                        does={you ? 'retract' : 'read'}
                        id={item.id}
                        link={item.link}
                        {teaching}
                        onswipe={async (_state: ItemState, place: Where) => setRead(item, !you, place)}
                        shape="row"
                    />
                {/snippet}
            </PictureRow>
        {/each}
    </Place>
    {#if refusal !== null && refusal.id === null}<Note bad>{refusal.text}</Note>{/if}
    {#if next !== null}
        <div class="more"><Button disabled={loading} onclick={() => void more(next)}>More</Button></div>
    {/if}
</MaintenancePage>

<style>
    .headline {
        margin: 2px 0 6px;
    }

    .more {
        margin-top: 24px;
    }
</style>
