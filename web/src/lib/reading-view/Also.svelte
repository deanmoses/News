<!--
  @component

  The other versions of an item's cluster, each linked to, or nothing when there are none
-->
<script lang="ts">
    import type { TabItem } from '@news/shared';
    import Meta from '#lib/ui/Meta.svelte';
    import { opening } from './opening.ts';

    interface Props {
        versions: TabItem['also'];
        /** Whether what follows sits close under it, as in the compact list. */
        tight?: boolean;
    }

    /** What marks a version of the cluster that is not an article. */
    const KIND_MARKS = { read: '', watch: '▶ ', listen: '🎧 ' } as const;

    let { versions, tight = false }: Props = $props();
</script>

{#if versions.length > 0}
    <div class:tight>
        <Meta block>
            Also:
            {#each versions as version, index (version.link)}
                {#if index > 0}<span class="dot">·</span>{/if}
                <a {...opening(version.link)}>
                    {KIND_MARKS[version.tab]}{version.source}
                </a>
            {/each}
        </Meta>
    </div>
{/if}

<style>
    div {
        margin: 2px 0 6px;
    }

    .tight {
        margin-bottom: 2px;
    }

    .dot {
        margin: 0 4px;
    }

    a {
        text-decoration: underline;
        text-underline-offset: 2px;
    }

    @media (hover: hover) {
        a:hover {
            color: var(--fg);
        }
    }
</style>
