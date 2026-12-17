import type Anthropic from '@anthropic-ai/sdk';
import { vi } from 'vitest';

// The model that scores and groups, as a test has it answer: over the network, or as the client the pipeline is given.

/** Where the model is asked. */
export const MODEL = 'https://api.anthropic.com/v1/messages';

type Asked = Anthropic.MessageCreateParamsNonStreaming;

/** What the model says of an item: an article that matches nothing, scored 80, but for what `fields` says. */
export function judgment(fields: object = {}): object {
    return {
        form: 'article',
        exclusions: [],
        interests: [],
        topic: 'Science',
        reason: 'A reason.',
        score: 80,
        ...fields,
    };
}

/** A message of the model's that holds `answer`: text as it is, and anything else as JSON. */
export function message(
    answer: unknown,
    {
        stopReason = 'end_turn',
        input = 100,
        output = 20,
    }: { stopReason?: string; input?: number; output?: number } = {},
): object {
    return {
        type: 'message',
        role: 'assistant',
        stop_reason: stopReason,
        content: [{ type: 'text', text: typeof answer === 'string' ? answer : JSON.stringify(answer) }],
        usage: { input_tokens: input, output_tokens: output },
    };
}

/** A message of the model's that says nothing, for the reason given. */
export function silence(stopReason: string): object {
    return { ...message('', { stopReason, output: 0 }), content: [] };
}

/** Whether the model is asked which of several items repeat one another, rather than to judge one. */
export function isGrouping(content: string): boolean {
    return content.startsWith('Here are');
}

/** What a request asks the model, after its prompt. */
export function contentOf({ messages }: Pick<Asked, 'messages'>): string {
    const content = messages[0]?.content;
    return typeof content === 'string' ? content : '';
}

/** Answers a request to MODEL: every item scores 80, and none repeats another. */
export async function modelAnswer(request: Request): Promise<Response> {
    const content = contentOf(await request.json<Asked>());
    return Response.json(message(isGrouping(content) ? { groups: [] } : judgment()));
}

/** A client whose every request `answer` answers, and the record of them. */
export function modelClient(answer: (body: Asked) => object | Promise<object>) {
    const create = vi.fn<(body: Asked) => Promise<object>>(async (body) => answer(body));
    return { create, client: { messages: { create } } as unknown as Pick<Anthropic, 'messages'> };
}
