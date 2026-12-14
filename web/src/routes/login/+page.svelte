<!--
  @component

  Logs the reader in with a passkey, or out
-->
<script lang="ts">
    import AuthPage from '#lib/auth/AuthPage.svelte';
    import { errorText } from '#lib/auth/api.ts';
    import { currentReader, logIn, logOut } from '#lib/auth/passkeys.ts';

    const reader = currentReader();
    let working = $state(false);
    let message = $state('');

    /** Loads the front page afresh once the session has changed; stays, saying why, when it could not. */
    async function changeSession(change: () => Promise<void>): Promise<void> {
        working = true;
        message = '';
        try {
            await change();
            location.assign('/');
        } catch (error) {
            message = errorText(error);
            working = false;
        }
    }

    function onLogIn(): void {
        void changeSession(logIn);
    }

    function onLogOut(): void {
        void changeSession(logOut);
    }
</script>

<AuthPage>
    {#await reader then name}
        {#if name === null}
            <p><button disabled={working} onclick={onLogIn} type="button">Log in with passkey</button></p>
        {:else}
            <p>You're logged in.</p>
            <p><button disabled={working} onclick={onLogOut} type="button">Log out</button></p>
        {/if}
    {:catch error}
        <p role="alert">Couldn't check whether you're logged in: {errorText(error)}</p>
    {/await}
    {#if message !== ''}
        <p role="alert">{message}</p>
    {/if}
</AuthPage>
