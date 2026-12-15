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
    import type { PageProps } from './$types';

    /** Things the tools in api/src/mcp/tools/ can do: promise nothing here that they cannot. */
    const EXAMPLES = [
        'What are potential sources of long form articles about science I might want to add?',
        'Add the site you just suggested to my sources',
        'Always show me everything from that site',
        'I’m seeing too much about space. Show me less.',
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
    <p class="intro">
        Manage your news by talking to an AI, such as Claude. You do this in the AI’s own app, once you’ve connected it
        here.
    </p>

    <section>
        <h2>Connected</h2>
        <ul>
            {#each connections as { id, app, access, since, site, lastUsed } (id)}
                <li class="connection">
                    <div>
                        {app}
                        <div class="meta">
                            {access === 'full' ? 'Can make changes' : 'Can only read'}, last used {dayOrToday(lastUsed)}
                        </div>
                        {#if isNamesake(app)}
                            <div class="meta">
                                Connected {displayDate(localDay(since))} from {site ?? 'a computer'}
                            </div>
                        {/if}
                    </div>
                    <button disabled={ending === id} onclick={() => void disconnect(id)} type="button">
                        Disconnect
                    </button>
                </li>
            {:else}
                <li class="none">Nothing is connected yet.</li>
            {/each}
        </ul>
    </section>

    <section>
        <h2>For example, you can ask</h2>
        <ul class="examples">
            {#each EXAMPLES as example (example)}
                <li>{example}</li>
            {/each}
        </ul>
    </section>

    <section>
        <h2>How to connect Claude</h2>
        <ol>
            <li>In Claude’s settings on the web, open Connectors and add a custom connector.</li>
            <li>
                Paste in <span class="address">{address}</span>
                <button onclick={() => void copy()} type="button">{isCopied ? 'Copied' : 'Copy'}</button>
            </li>
            <li>Sign in with your passkey and choose “Read, and make changes I ask for”.</li>
        </ol>
    </section>

    {#if refusal !== null}
        <p class="bad">{refusal}</p>
    {/if}
</MaintenancePage>

<style>
    /* Drawn as the sources page is: a line under each heading, then plain text. */
    p {
        margin: 0;
        color: var(--mut);
        font-size: var(--fs-text);
    }

    .intro {
        margin-bottom: 28px;
    }

    section {
        margin-bottom: 40px;
    }

    h2 {
        margin: 0 0 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--line);
        font-size: var(--fs-title);
    }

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
        padding: 8px 0;
        overflow-wrap: anywhere;
    }

    .none {
        color: var(--mut);
        font-size: var(--fs-text);
    }

    .address {
        color: var(--fg);
        font-weight: 600;
        overflow-wrap: anywhere;
    }

    /* A link in all but name. The padding makes it tall enough to hit with a thumb, and the margin takes it back. */
    button {
        flex: none;
        margin: -10px;
        padding: 10px;
        border: 0;
        background: none;
        color: var(--acc);
        font: inherit;
        font-size: var(--fs-text);
        cursor: pointer;
    }

    ol button {
        margin-left: 0;
    }

    button:disabled {
        color: var(--mut);
        cursor: default;
    }

    .meta {
        color: var(--mut);
        font-size: var(--fs-meta);
    }

    .bad {
        color: var(--no);
        overflow-wrap: anywhere;
    }
</style>
