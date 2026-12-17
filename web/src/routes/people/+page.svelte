<!--
  @component

  The people page: everyone else who reads here, each with a button that follows them or stops, and which of them follow
  the user. Whom anyone else follows is theirs alone to know, and the Worker never says
-->
<script lang="ts">
    import { API, PERSON, type Person } from '@news/shared';
    import * as valibot from 'valibot';
    import { errorText, okJson, send } from '#lib/http.ts';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import { newcomer } from '#lib/newcomer.svelte.ts';
    import { displayName } from '#lib/people.ts';
    import StartReading from '#lib/StartReading.svelte';
    import Button from '#lib/ui/Button.svelte';
    import Icon from '#lib/ui/Icon.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import Row from '#lib/ui/Row.svelte';
    import { CLOSING } from '#lib/wording.ts';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
    /** Those followed or no longer followed here, as the Worker answered, since the list was read. */
    const changed = $state<Record<string, Person>>({});
    let people = $derived(data.people.map((person) => changed[person.username] ?? person));
    let saving = $state<string | null>(null);
    let refusal = $state<string | null>(null);

    async function follow({ username, following }: Person): Promise<void> {
        saving = username;
        refusal = null;
        try {
            const path = `${API.people}/${encodeURIComponent(username)}/following`;
            changed[username] = valibot.parse(PERSON, await okJson(await send(following ? 'DELETE' : 'PUT', path)));
            if (!following) {
                newcomer.follow();
            }
        } catch (error) {
            refusal = errorText(error);
        }
        saving = null;
    }
</script>

<svelte:head><title>People</title></svelte:head>

<MaintenancePage current="/people">
    {#snippet intro()}
        Follow people to see stories they <span aria-label={CLOSING.read.label.toLowerCase()} role="img">
            <Icon name={CLOSING.read.icon} inline size={15} />
        </span> in your news.
    {/snippet}

    {#if people.length === 0}
        <Note>Nobody else is here yet.</Note>
    {/if}
    <ul>
        {#each people as person (person.username)}
            <Row>
                <div>
                    <span>
                        {displayName(person.username)}
                        {#if person.followsYou}<Meta block>Follows you</Meta>{/if}
                    </span>
                    <Button
                        disabled={saving === person.username}
                        look={person.following ? 'secondary' : 'primary'}
                        onclick={() => void follow(person)}
                    >
                        <Icon name={person.following ? 'unfollow' : 'follow'} size={17} />
                        {person.following ? 'Unfollow' : 'Follow'}
                    </Button>
                </div>
            </Row>
        {/each}
    </ul>
    {#if refusal !== null}
        <Note bad>{refusal}</Note>
    {/if}
</MaintenancePage>
<StartReading />

<style>
    div {
        display: flex;
        gap: 16px;
        align-items: center;
        justify-content: space-between;
    }
</style>
