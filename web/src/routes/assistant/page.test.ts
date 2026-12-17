import { API, type CONNECTIONS } from '@news/shared';
import type { InferInput } from 'valibot';
import { describe, expect, it } from 'vitest';
import { ORIGIN, answering, draw, missing, said } from '#testing/pages.ts';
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
});
