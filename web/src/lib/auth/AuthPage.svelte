<!--
  @component

  A page that shows one short message in the middle of the screen: logging in, or creating a passkey
-->
<script lang="ts">
    import type { Snippet } from 'svelte';

    interface Props {
        children: Snippet;
    }

    let { children }: Props = $props();
</script>

<!-- Every page names itself: a title stays in the browser after its page is left, until another is set. -->
<svelte:head><title>Mo News</title></svelte:head>

<main>
    {@render children()}
</main>

<style>
    main {
        display: grid;
        gap: 16px;
        align-content: center;
        justify-items: center;
        min-height: 100dvh;
        padding: 24px;
        font-family: var(--serif);
        text-align: center;

        /* The page's own elements arrive from the route, outside this component's scope. */
        :global {
            p {
                margin: 0;
            }

            button {
                padding: 12px 24px;
                border: 1px solid currentcolor;
                border-radius: 999px;
                background: none;
                color: inherit;
                font: inherit;
                cursor: pointer;

                &:disabled {
                    opacity: 0.5;
                    cursor: default;
                }

                @media (hover: hover) {
                    &:hover:enabled {
                        background: var(--hover);
                    }
                }
            }
        }
    }
</style>
