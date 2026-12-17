<!--
  @component

  Where a user brings in the sources they follow elsewhere, from the OPML file of another feed reader or podcast app: each
  that can be followed, as on the sources page, with a button that follows all but those worth a look first
-->
<script lang="ts">
    import { ADD_SOURCES_MAX, API, SOURCE } from '@news/shared';
    import * as valibot from 'valibot';
    import { errorText, okJson, post } from '#lib/http.ts';
    import { type Offer, type Offered, offerOf } from '#lib/importing.ts';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import { feedsIn } from '#lib/opml.ts';
    import { SourceChanges } from '#lib/source-changes.svelte.ts';
    import SourceRow from '#lib/SourceRow.svelte';
    import { alphabetical } from '#lib/sources.ts';
    import StartReading from '#lib/StartReading.svelte';
    import Button from '#lib/ui/Button.svelte';
    import InlineLink from '#lib/ui/InlineLink.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import Row from '#lib/ui/Row.svelte';

    /** The heading of those that the button passes over. */
    const APART = 'Excluded from "Follow All"';

    /** What following them all answers. */
    const ADDED = valibot.object({ sources: valibot.array(SOURCE) });

    const changes = new SourceChanges();
    let input = $state<HTMLInputElement>();
    let offer = $state.raw<Offer | null>(null);
    let busy = $state<'checking' | 'following' | null>(null);
    let refusal = $state<string | null>(null);

    let byAddress = $derived(new Map(offer?.sources.map((each) => [each.source.feedUrl, each])));
    /** Those that "Follow All" takes, as the page lists them. */
    let main = $derived(kindsOf((each) => each.apart === null));
    let apart = $derived(kindsOf((each) => each.apart !== null));
    /** Those it would follow now. One the user has followed and stopped again is left alone. */
    let left = $derived(offeredIn(main).filter(({ source }) => !changes.isTouched(source)));

    function kindsOf(which: (each: Offered) => boolean) {
        return alphabetical(offer?.sources.filter((each) => which(each)).map(({ source }) => source) ?? []);
    }

    function offeredIn(kinds: ReturnType<typeof kindsOf>): Offered[] {
        return kinds
            .flatMap(({ groups }) => groups.flatMap(({ sources }) => sources))
            .flatMap((source) => byAddress.get(source.feedUrl) ?? []);
    }

    async function read(file: File | undefined): Promise<void> {
        if (file === undefined) {
            return;
        }
        busy = 'checking';
        refusal = null;
        try {
            offer = await offerOf(feedsIn(await file.text()));
        } catch (error) {
            refusal = errorText(error);
        }
        busy = null;
    }

    async function followAll(): Promise<void> {
        busy = 'following';
        refusal = null;
        try {
            const wanted = left.slice(0, ADD_SOURCES_MAX).map((each) => each.add);
            const answer = await okJson(await post(`${API.settingsSources}/import`, { sources: wanted }));
            for (const source of valibot.parse(ADDED, answer).sources) {
                changes.take(source);
            }
        } catch (error) {
            refusal = errorText(error);
        }
        busy = null;
    }
</script>

{#snippet back()}<InlineLink href="/sources/add">‹ Add Sources</InlineLink>{/snippet}

{#snippet all()}
    <Button disabled={busy !== null} look="primary" onclick={() => void followAll()}>Follow All</Button>
{/snippet}

{#snippet row({ source, add, apart: why }: Offered)}
    <SourceRow
        {changes}
        followLook="secondary"
        notes={why === null ? [] : [`Excluded because: ${why}`]}
        onfollow={(wanted: boolean) => void changes.follow(source, wanted, add)}
        {source}
    />
{/snippet}

<svelte:head><title>Import Sources</title></svelte:head>

<MaintenancePage action={left.length > 0 ? all : undefined} current="/sources" intro={back} title="Import Sources">
    {#if offer === null}
        <MaintenanceSection label="Import">
            <div class="choose">
                <p>Choose the OPML file that your feed reader or podcast app exported.</p>
                <!-- It takes any file: an iPhone does not let one be chosen whose type it does not know, as it may not OPML. -->
                <input
                    bind:this={input}
                    hidden
                    onchange={({ currentTarget }) => {
                        void read(currentTarget.files?.[0]);
                        // So that the same file can be chosen again.
                        currentTarget.value = '';
                    }}
                    type="file"
                />
                <Button disabled={busy !== null} look="primary" onclick={() => input?.click()}>
                    {busy === null ? 'Choose file' : 'Checking its feeds…'}
                </Button>
            </div>
            {#if refusal !== null}<Note bad>{refusal}</Note>{/if}
        </MaintenanceSection>
    {:else}
        {#if offer.sources.length === 0 && offer.refused.length === 0}
            <Note>You follow everything in that file already.</Note>
        {/if}
        {#if refusal !== null}<Note bad>{refusal}</Note>{/if}
        {#each main as { kind, label, groups } (kind)}
            <MaintenanceSection icon={kind} {label}>
                <ul>
                    {#each offeredIn([{ kind, label, groups }]) as each (each.source.feedUrl)}{@render row(each)}{/each}
                </ul>
            </MaintenanceSection>
        {/each}
        {#if apart.length > 0}
            <MaintenanceSection label={APART} open>
                <ul>
                    {#each offeredIn(apart) as each (each.source.feedUrl)}{@render row(each)}{/each}
                </ul>
            </MaintenanceSection>
        {/if}
        {#if offer.refused.length > 0}
            <MaintenanceSection label="Can't be followed" open={false}>
                <ul>
                    {#each offer.refused as { name, why }, index (index)}
                        <Row>
                            {name}
                            <Meta block>Can't follow because: {why}</Meta>
                        </Row>
                    {/each}
                </ul>
            </MaintenanceSection>
        {/if}
    {/if}
</MaintenancePage>
<StartReading />

<style>
    .choose {
        display: flex;
        flex-direction: column;
        gap: 14px;
        align-items: start;
    }
</style>
