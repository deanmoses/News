import { type Component, mount, unmount } from 'svelte';
import { onTestFinished, vi } from 'vitest';

// Draws a page in a stand-in for a browser from what the Worker would answer. A push to main deploys, and a page that
// throws while it draws passes the type check, the lint and the tests of the logic under it. So the page tests ask that
// each page draws, shows what it was given and sends what its buttons say; what the logic does has tests of its own. All
// of the data is made up.

export const ORIGIN = 'https://news.example';

/** The address the page is drawn at, as SvelteKit would tell it. */
export const page = { url: new URL(ORIGIN), params: {}, state: {}, route: { id: '/' } };

/** Has the next page be drawn at `address`. */
export function visit(address: string, params: Record<string, string> = {}): void {
    page.url = new URL(address, ORIGIN);
    page.params = params;
}

/** A change the page asked the Worker for: its method and path, and its body when it had one. */
type Sent = [request: string, body?: unknown];

let changes: Sent[] = [];

/** Every change the page has asked the Worker for in this test, in order. */
export function sent(): Sent[] {
    return changes;
}

/** Forgets what the last test sent. */
export function forget(): void {
    changes = [];
}

/**
 * Has the Worker answer each request with what `answers` holds for it, and any other with a 404. What is read is there by
 * its path, and what changes something by its method too, as `PUT /api/item-state`. A function is called for the answer.
 */
export function answering(answers: Record<string, unknown>): void {
    vi.stubGlobal('fetch', async (address: string, { method = 'GET', body }: RequestInit = {}) => {
        const { pathname } = new URL(address, ORIGIN);
        const request = method === 'GET' ? pathname : `${method} ${pathname}`;
        if (method !== 'GET') {
            changes.push(typeof body === 'string' ? [request, JSON.parse(body)] : [request]);
        }
        const answer = answers[request];
        if (typeof answer === 'function') {
            return (answer as () => Response | Promise<Response>)();
        }
        return answer === undefined
            ? Response.json({ errorMessage: `Nothing at ${pathname}` }, { status: 404 })
            : Response.json(answer);
    });
}

/** What a loader answers for the address being drawn. */
export async function loaded(load: unknown): Promise<object> {
    const event = { url: page.url, params: page.params, untrack: <Value>(read: () => Value) => read() };
    return (load as (given: object) => Promise<object>)(event);
}

/** Draws a page until the test ends, given what its loader answered when it has one. */
export async function draw(component: unknown, load?: unknown): Promise<void> {
    const data = load === undefined ? undefined : await loaded(load);
    const drawn = mount(component as Component<{ data: unknown }>, { target: document.body, props: { data } });
    onTestFinished(async () => unmount(drawn));
}

/** The first of the round buttons that a hover shows, by what it does. */
export function mark(label: string): HTMLButtonElement | null {
    return document.querySelector<HTMLButtonElement>(`[aria-label="${CSS.escape(label)}"]`);
}

/** The first button with these words on it and no others, anywhere on the page or within a part of it. */
export function button(words: string, within = 'body'): HTMLButtonElement | undefined {
    return [...document.querySelectorAll<HTMLButtonElement>(`${within} button`)].find((one) => said(one) === words);
}

/** Swipes what holds an element `dx` pixels sideways, right when it is positive. */
export function swipe(element: Element | null, dx: number): void {
    const send = (type: string, clientX: number): void => {
        element?.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX }));
    };
    send('pointerdown', 0);
    send('pointermove', dx);
    send('pointerup', dx);
}

/** Types over what a field of the page holds. */
export function typeIn(selector: string, text: string): void {
    const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    if (field === null) {
        throw new Error(`No ${selector} to type in`);
    }
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Submits the page's one form, as its Done button does. */
export function submit(): void {
    document.querySelector('main form')?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
}

/** What the page says, or a part of it, its white space evened out. */
export function said(within: Element = document.body): string {
    return within.textContent.replaceAll(/\s+/gv, ' ').trim();
}

/**
 * Which of `texts` the page does not say, to be polled until it is none of them, since a page asks for some of what it
 * shows only once it is there.
 */
export function missing(...texts: string[]): () => string[] {
    return () => texts.filter((text) => !said().includes(text));
}
