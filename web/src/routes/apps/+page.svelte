<!--
  @component

  The apps page: the apps the reader has connected, such as Claude, each with a button that disconnects it
-->
<script lang="ts">
    import { API } from '@news/shared';
    import { dayAndTime } from '#lib/dates.ts';
    import { errorText, ok, send } from '#lib/http.ts';
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
    /** Those disconnected here, since the list was read. */
    const ended = $state<string[]>([]);
    let refusal = $state<string | null>(null);
    let ending = $state<string | null>(null);
    let connections = $derived(data.connections.filter(({ id }) => !ended.includes(id)));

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

<svelte:head><title>Apps</title></svelte:head>

<MaintenancePage current="/apps">
    <p>Apps you have let read or change your news. One connection can serve all your devices.</p>
    {#if refusal !== null}
        <p class="bad">{refusal}</p>
    {/if}
    <ul>
        {#each connections as { id, app, access, since, site, lastUsed } (id)}
            <li>
                <div>
                    {app}
                    <div class="meta">
                        {site ?? 'On a computer'} • {access === 'full' ? 'reads and makes changes' : 'only reads'}
                    </div>
                    <div class="meta">Connected {dayAndTime(since)} • last used {dayAndTime(lastUsed)}</div>
                </div>
                <button disabled={ending === id} onclick={() => void disconnect(id)} type="button">Disconnect</button>
            </li>
        {:else}
            <li class="meta">No apps are connected.</li>
        {/each}
    </ul>
</MaintenancePage>

<style>
    p {
        margin: 0 0 28px;
        color: var(--mut);
        font-size: var(--fs-text);
    }

    .bad {
        color: var(--no);
        overflow-wrap: anywhere;
    }

    li {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 14px 0;
        border-top: 1px solid var(--line);
        overflow-wrap: anywhere;
    }

    button {
        flex: none;
        padding: 8px 14px;
        border: 1px solid var(--line);
        border-radius: var(--radius-s);
        background: var(--card);
        color: var(--fg);
        font: inherit;
        font-size: var(--fs-text);
        cursor: pointer;
    }

    button:disabled {
        color: var(--mut);
        cursor: default;
    }

    .meta {
        color: var(--mut);
        font-size: var(--fs-meta);
    }
</style>
