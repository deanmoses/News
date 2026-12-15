<!--
  @component

  The sources page: what the reader follows, by kind and then by how they regard it. It only shows them; they are changed
  over MCP. Each links to the search for its name, which finds what it has published
-->
<script lang="ts">
    import MaintenancePage from '#lib/MaintenancePage.svelte';
    import MaintenanceSection from '#lib/MaintenanceSection.svelte';
    import { hrefOf } from '#lib/reading-view/place.ts';
    import { followed } from '#lib/sources.ts';
    import type { PageProps } from './$types';

    let { data }: PageProps = $props();
    let kinds = $derived(followed(data.sources));
</script>

<svelte:head><title>Sources</title></svelte:head>

<MaintenancePage current="/sources">
    {#snippet intro()}
        {kinds.length > 0 ? 'Your news comes from these sources.' : 'You follow no sources yet.'}
        To manage them, <a class="inline" href="/assistant">talk to an AI</a>.
    {/snippet}

    {#each kinds as { kind, label, groups } (kind)}
        <MaintenanceSection icon={kind} {label}>
            {#each groups as group (group.label)}
                <!-- A kind the reader regards all alike is a plain list. -->
                {#if groups.length > 1 || group.label !== 'Others'}
                    <h3>{group.label}</h3>
                {/if}
                <ul>
                    {#each group.sources as { name, sections } (name)}
                        <li>
                            <a href={hrefOf({ tab: kind, query: name, trial: null })}>
                                {name}
                                {#if sections.length > 0}
                                    <span class="meta">{sections.join(' • ')}</span>
                                {/if}
                            </a>
                        </li>
                    {/each}
                </ul>
            {/each}
        </MaintenanceSection>
    {/each}
</MaintenancePage>

<style>
    h3 {
        margin: 16px 0 0;
        color: var(--mut);
        font-weight: 600;
        font-size: var(--fs-meta);
    }

    /* Two columns where there is room for them, read down one and then the other. */
    ul {
        columns: 280px;
        column-gap: 24px;
        margin-top: 4px;
    }

    li {
        break-inside: avoid;
    }

    .inline {
        color: var(--acc);
    }

    /* Tall enough to hit with a thumb. */
    li a {
        display: flex;
        flex-direction: column;
        justify-content: center;
        min-height: 44px;
        padding: 6px 0;
        overflow-wrap: anywhere;
    }

    @media (hover: hover) {
        li a:hover {
            color: var(--acc);
        }

        .inline:hover {
            text-decoration: underline;
        }
    }
</style>
