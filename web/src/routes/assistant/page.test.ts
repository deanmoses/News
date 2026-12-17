import { API, type CONNECTIONS } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it, vi } from 'vitest';
import { ORIGIN, answering, button, draw, missing, said, sent } from '#testing/pages.ts';
import AssistantPage from './+page.svelte';
import { load as loadAssistantPage } from './+page.ts';

describe('the assistant page', () => {
    type Connections = InferInput<typeof CONNECTIONS>['connections'];

    const ASSISTANT = {
        id: 'a',
        app: 'Example Assistant',
        access: 'full',
        since: '2026-12-02T12:00:00.000Z',
        site: 'assistant.example',
        lastUsed: '2026-12-04T12:00:00.000Z',
    } satisfies Connections[number];

    it('says what to ask an AI and how to connect one', async () => {
        answering({ [API.connections]: { connections: [] } });

        await draw(AssistantPage, loadAssistantPage);

        await expect
            .poll(
                missing(
                    'Manage your news by talking to an AI',
                    'Add the site you just suggested to my sources',
                    'Nothing is connected yet.',
                    'For example, you can ask',
                    'How to connect Claude',
                    `${ORIGIN}/mcp`,
                ),
            )
            .toStrictEqual([]);
        expect(said()).not.toContain('Disconnect');
    });

    it('lists those connected', async () => {
        const connections: Connections = [
            ASSISTANT,
            { ...ASSISTANT, id: 'b', app: 'Example User', access: 'read', lastUsed: new Date().toISOString() },
        ];
        answering({ [API.connections]: { connections } });

        await draw(AssistantPage, loadAssistantPage);

        await expect
            .poll(
                missing(
                    'Example Assistant Can make changes, last used Dec 4',
                    'Example User Can only read, last used today at',
                ),
            )
            .toStrictEqual([]);
        expect(said()).not.toContain('from assistant.example');
    });

    it('tells two of the same name apart', async () => {
        const connections: Connections = [
            ASSISTANT,
            { ...ASSISTANT, id: 'b', since: '2026-12-01T12:00:00.000Z', site: null },
        ];
        answering({ [API.connections]: { connections } });

        await draw(AssistantPage, loadAssistantPage);

        await expect
            .poll(missing('Connected Dec 2 from assistant.example', 'Connected Dec 1 from a computer'))
            .toStrictEqual([]);
    });

    it('disconnects the one whose button is pressed', async () => {
        const connections: Connections = [ASSISTANT, { ...ASSISTANT, id: 'b/2', app: 'Another' }];
        const path = `DELETE ${API.connections}/b%2F2`;
        answering({ [API.connections]: { connections }, [path]: () => new Response(null, { status: 204 }) });
        await draw(AssistantPage, loadAssistantPage);

        [...document.querySelectorAll('li')]
            .find((row) => said(row).startsWith('Another'))
            ?.querySelector('button')
            ?.click();

        await expect.poll(() => said().includes('Another')).toBe(false);
        expect(said()).toContain('Example Assistant');
        expect(sent()).toStrictEqual([[path]]);
    });

    it('says why one could not be disconnected, and keeps it', async () => {
        answering({ [API.connections]: { connections: [ASSISTANT] } });
        await draw(AssistantPage, loadAssistantPage);

        button('Disconnect')?.click();

        await expect
            .poll(missing(`Nothing at ${API.connections}/a`, 'Example Assistant', 'Disconnect'))
            .toStrictEqual([]);
    });

    it('copies the address to connect to', async () => {
        const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
        answering({ [API.connections]: { connections: [] } });
        await draw(AssistantPage, loadAssistantPage);

        button('Copy')?.click();

        await expect.poll(() => button('Copied')).toBeDefined();
        expect(copied).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/mcp`);
    });
});
