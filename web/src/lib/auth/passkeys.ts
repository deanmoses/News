/**
 * Logging in with a passkey, creating one from an invite, and logging out.
 *
 * The WebAuthn library is imported where it is used, so a reader already logged in never downloads it.
 */
import type {
    PublicKeyCredentialCreationOptionsJSON,
    PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { API, AUTH_STATUS, INVITE_STATUS } from '@news/shared';
import * as valibot from 'valibot';
import { okJson, post, serverMessage } from './api.ts';

/** What an invite link can do, asked before offering to create a passkey with it. */
export type InviteCheck = { live: true; username: string } | { live: false; message: string };

/** The logged-in reader's name, or null for anyone else. */
export async function currentReader(): Promise<string | null> {
    const response = await fetch(API.authStatus, { headers: { accept: 'application/json' } });
    return valibot.parse(AUTH_STATUS, await okJson(response)).reader;
}

export async function checkInvite(token: string): Promise<InviteCheck> {
    const response = await post(API.checkInvite, { token });
    return response.ok
        ? { live: true, username: valibot.parse(INVITE_STATUS, await response.json()).username }
        : { live: false, message: await serverMessage(response) };
}

export async function createPasskey(token: string): Promise<void> {
    const { startRegistration } = await import('@simplewebauthn/browser');
    const optionsJSON = await okJson(await post(API.registerOptions, { token }));
    if (!isCreationOptions(optionsJSON)) throw new Error('Expected options for creating a passkey');
    const response = await ceremony(startRegistration({ optionsJSON }));
    await okJson(await post(API.registerVerify, { token, response }));
}

export async function logIn(): Promise<void> {
    const { startAuthentication } = await import('@simplewebauthn/browser');
    const optionsJSON = await okJson(await post(API.loginOptions));
    if (!isRequestOptions(optionsJSON)) throw new Error('Expected options for logging in with a passkey');
    const response = await ceremony(startAuthentication({ optionsJSON }));
    await okJson(await post(API.loginVerify, response));
}

export async function logOut(): Promise<void> {
    await okJson(await post(API.logout));
}

/**
 * The browser's answer to the passkey prompt. Dismissing the prompt and letting it time out are one error that the
 * browser words for developers, so it is reworded for the person who just did one of them.
 */
async function ceremony<T>(prompt: Promise<T>): Promise<T> {
    try {
        return await prompt;
    } catch (error) {
        if (error instanceof Error && error.name === 'NotAllowedError') {
            throw new Error('The passkey prompt was closed or timed out. Try again.', { cause: error });
        }
        throw error;
    }
}

/** Only the fields each ceremony needs are checked here; the browser checks the rest of the options when it runs one. */
function isRequestOptions(body: unknown): body is PublicKeyCredentialRequestOptionsJSON {
    return typeof body === 'object' && body !== null && 'challenge' in body && typeof body.challenge === 'string';
}

function isCreationOptions(body: unknown): body is PublicKeyCredentialCreationOptionsJSON {
    return isRequestOptions(body) && 'rp' in body && 'user' in body && 'pubKeyCredParams' in body;
}
