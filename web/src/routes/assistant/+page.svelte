<!--
  @component

  The assistant page: the AIs the reader has connected, each with a button that disconnects it, what they can ask one to
  do for them here, and how to connect one
-->
<script lang="ts">
    import { API, MCP_PATH } from '@news/shared';
    import { page } from '$app/state';
    import { displayDate, localDay, dayOrToday } from '#lib/dates.ts';
    import { errorText, ok, send } from '#lib/http.ts';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import Button from '#lib/ui/Button.svelte';
    import Meta from '#lib/ui/Meta.svelte';
    import Note from '#lib/ui/Note.svelte';
    import Row from '#lib/ui/Row.svelte';
    import type { PageProps } from './$types';

    /** Things the tools in api/src/mcp/tools/ can do: promise nothing here that they cannot. */
    const EXAMPLES = [
        'What are potential sources of long form articles about science I might want to add?',
        'Add the site you just suggested to my sources',
        'Always show me everything from that site',
        'Check for new articles now',
        'I’m seeing too much about space. Show me less.',
        'Add pottery to my likes, until the end of June',
    ];

    let { data }: PageProps = $props();
    /** Those disconnected here, since the list was read. */
    const ended = $state<string[]>([]);
    let refusal = $state<string | null>(null);
    let ending = $state<string | null>(null);
    let isCopied = $state(false);
    let connections = $derived(data.connections.filter(({ id }) => !ended.includes(id)));
    let address = $derived(`${page.url.origin}${MCP_PATH}`);

    /** Whether another connection goes by the same name, so that more has to be said to tell them apart. */
    function isNamesake(app: string): boolean {
        return connections.filter((connection) => connection.app === app).length > 1;
    }

    async function copy(): Promise<void> {
        refusal = null;
        try {
            await navigator.clipboard.writeText(address);
            isCopied = true;
        } catch (error) {
            refusal = errorText(error);
        }
    }

    async function disconnect(id: string): Promise<void> {
        ending = id;
        refusal = null;
        try {
            await ok(await send('DELETE', `${API.connections}/${encodeURIComponent(id)}`));
            ended.push(id);
        } catch (error) {
            refusal = errorText(error);
        }
        ending = null;
    }
</script>

<svelte:head><title>Assistant</title></svelte:head>

<MaintenancePage current="/assistant">
    {#snippet intro()}
        Manage your news by talking to an AI, such as Claude. You do this in the AI’s own app, once you’ve connected it
        here.
    {/snippet}

    <MaintenanceSection label="Connected">
        {#if connections.length === 0}
            <Note>Nothing is connected yet.</Note>
        {/if}
        <ul>
            {#each connections as { id, app, access, since, site, lastUsed } (id)}
                <Row>
                    <div class="connection">
                        <div>
                            {app}
                            <Meta block>
                                {access === 'full' ? 'Can make changes' : 'Can only read'}, last used {dayOrToday(
                                    lastUsed,
                                )}
                            </Meta>
                            {#if isNamesake(app)}
                                <Meta block>
                                    Connected {displayDate(localDay(since))} from {site ?? 'a computer'}
                                </Meta>
                            {/if}
                        </div>
                        <Button disabled={ending === id} onclick={() => void disconnect(id)}>Disconnect</Button>
                    </div>
                </Row>
            {/each}
        </ul>
    </MaintenanceSection>

    <MaintenanceSection label="For example, you can ask">
        <ul class="examples">
            {#each EXAMPLES as example (example)}
                <li>{example}</li>
            {/each}
        </ul>
    </MaintenanceSection>

    <MaintenanceSection label="How to connect Claude">
        <ol>
            <li>In Claude’s settings on the web, open Connectors and add a custom connector.</li>
            <li>
                Paste in <span class="address">{address}</span>
                <Button onclick={() => void copy()}>{isCopied ? 'Copied' : 'Copy'}</Button>
            </li>
            <li>Sign in with your passkey and choose “Read and make changes”.</li>
        </ol>
    </MaintenanceSection>

    {#if refusal !== null}
        <Note bad>{refusal}</Note>
    {/if}
</MaintenancePage>

<style>
    /* Grey is what explains. White is left for what is the reader's, and for the address they are to paste. */
    .examples,
    ol {
        padding-left: 22px;
        color: var(--mut);
        font-size: var(--fs-text);
    }

    .examples {
        list-style: disc;
    }

    ol {
        list-style: decimal;
    }

    .examples li,
    ol li {
        margin: 8px 0;
        padding-left: 4px;
    }

    .connection {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
    }

    .address {
        margin-right: 6px;
        color: var(--fg);
        font-weight: 600;
        overflow-wrap: anywhere;
    }
</style>
