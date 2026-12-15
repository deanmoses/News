import { APIError } from '@anthropic-ai/sdk';

// What is said of a request to the model that got no answer, for the status page.

/** Statuses of 4xx that may go better when the request is tried again. */
const PASSING: ReadonlySet<number> = new Set([408, 409, 429]);

/**
 * Why a request failed, in the API's own words when it has any. The SDK's message also holds the request's id, which
 * would make one fault, such as a spending limit, read as a different one for every item.
 */
export function faultOf(error: unknown): string {
    if (error instanceof APIError && error.status !== undefined && typeof error.apiMessage === 'string') {
        return `Anthropic answered ${String(error.status)}: ${error.apiMessage}`;
    }
    // A Workflow puts the class of an error that ended a step before its message.
    return (error instanceof Error ? error.message : String(error)).replace(/^NonRetryableError: /v, '');
}

/** Whether the API refused the request itself, as for a spent limit or a bad key, so that trying again is no use. */
export function isRefusal(error: unknown): boolean {
    const status: unknown = error instanceof APIError ? error.status : undefined;
    return typeof status === 'number' && status >= 400 && status < 500 && !PASSING.has(status);
}
