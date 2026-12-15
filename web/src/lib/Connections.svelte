<!--
  @component

  The apps the reader has connected, such as Claude, each with a button that disconnects it. Nothing when there are none
-->
<script lang="ts">
    import { API, CONNECTIONS, type Connection } from '@news/shared';
    import { dayAndTime } from '#lib/dates.ts';
    import { errorText, getJson, ok, send } from '#lib/http.ts';

    let connections = $state<Connection[]>([]);
    let refusal = $state<string | null>(null);
    let ending = $state<string | null>(null);

    async function load(): Promise<void> {
        try {
            connections = (await getJson(API.connections, CONNECTIONS))?.connections ?? [];
        } catch (error) {
            refusal = errorText(error);
        }
    }

    async function disconnect(id: string): Promise<void> {
        ending = id;
        refusal = null;
        try {
            await ok(await send('DELETE', `${API.connections}/${encodeURIComponent(id)}`));
            connections = connections.filter((connection) => connection.id !== id);
        } catch (error) {
            refusal = errorText(error);
        }
        ending = null;
    }

    void load();
</script>

{#if connections.length > 0 || refusal !== null}
    <section>
        <h2>Connected apps</h2>
        {#if refusal !== null}
            <p>{refusal}</p>
        {/if}
        <ul>
            {#each connections as { id, app, access, since } (id)}
                <li>
                    <div>
                        {app}
                        <div class="meta">
                            {access === 'full' ? 'Reads and makes changes' : 'Only reads'} • since {dayAndTime(
                                new Date(since),
                            )}
                        </div>
                    </div>
                    <button disabled={ending === id} onclick={() => void disconnect(id)} type="button">
                        Disconnect
                    </button>
                </li>
            {/each}
        </ul>
    </section>
{/if}

<style>
    section {
        margin-top: 40px;
    }

    h2 {
        margin: 0 0 10px;
        font-size: var(--fs-body);
    }

    p {
        color: var(--no);
        font-size: var(--fs-text);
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
