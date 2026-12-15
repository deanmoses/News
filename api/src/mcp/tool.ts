import type { McpServer } from '@modelcontextprotocol/server';
import type { TokenScope } from '@news/shared';
import { type StandardJsonSchema, toStandardJsonSchema } from '@valibot/to-json-schema';
import type * as valibot from 'valibot';
import { type Actor, Refused } from '../settings/changes';

// What every MCP tool is made of. `.claude/rules/mcp.md` says how to add one and the rules a tool keeps.

/** What a tool acts with: the Worker's bindings and whoever signed in, which is the only way a tool learns who. */
export interface Caller {
    env: Env;
    /** The reader it acts for, and the app it came through, which a change to the settings records. */
    actor: Extract<Actor, { via: 'token' }>;
    /** What the reader let the app do. */
    access: TokenScope;
}

/** A tool, ready to be put on the server of one request. */
export interface Tool {
    /** The access it needs: `read` for one that changes nothing, `full` for any other. */
    access: TokenScope;
    register: (server: McpServer, caller: Caller) => void;
}

interface Definition<Input extends valibot.GenericSchema> {
    /** In snake_case, for what the person means by it rather than for how it is stored. Export it by the same name. */
    name: string;
    /** What the person sees it called when asked to approve it. */
    title: string;
    /** For the model: what it does, when to use it, and what to say or ask first. */
    description: string;
    access: TokenScope;
    /** Whether it reaches an address the model gives, beyond the site's own data. */
    asksOutside?: boolean;
    /** Whether all it changes is to add something, so that it can replace or take away nothing of the person's. */
    onlyAdds?: boolean;
    /** Describe every field with v.description(): the model reads that too. */
    input: Input;
    /** Does it, by calling what the site's own routes call. What it answers reaches the model as JSON. */
    run: (input: valibot.InferOutput<Input>, caller: Caller) => Promise<unknown>;
}

/**
 * `input` with the JSON Schema the model is shown of it. JSON Schema has no word for some of what valibot does, such as
 * trimming, and that is left out: valibot still does it to what the model sends, and says what is wrong with the rest.
 */
function inputSchemaOf<Input extends valibot.GenericSchema>(
    input: Input,
): StandardJsonSchema<valibot.InferInput<Input>, valibot.InferOutput<Input>> {
    const { '~standard': standard } = toStandardJsonSchema(input);
    const lenient: typeof standard.jsonSchema.input = (options) =>
        standard.jsonSchema.input({ ...options, libraryOptions: { errorMode: 'ignore' } });
    return { '~standard': { ...standard, jsonSchema: { ...standard.jsonSchema, input: lenient } } };
}

/** Defines a tool. What its operation refuses is told to the model, which can put it right; a fault is only logged. */
export function tool<Input extends valibot.GenericSchema>(definition: Definition<Input>): Tool {
    const { name, title, description, access, asksOutside = false, onlyAdds = false, input, run } = definition;
    const inputSchema = inputSchemaOf(input);
    const isReadOnly = access === 'read';
    return {
        access,
        register: (server, caller) => {
            server.registerTool(
                name,
                {
                    title,
                    description,
                    inputSchema,
                    // What an app goes by when it decides whether to ask the person first.
                    annotations: {
                        title,
                        readOnlyHint: isReadOnly,
                        destructiveHint: !isReadOnly && !onlyAdds,
                        openWorldHint: asksOutside,
                    },
                },
                async (given: valibot.InferOutput<Input>) => {
                    try {
                        return said(JSON.stringify(await run(given, caller)));
                    } catch (error) {
                        if (error instanceof Refused) {
                            return { ...said(error.message), isError: true };
                        }
                        console.error({
                            event: 'mcp_tool_exception',
                            tool: name,
                            error: String(error),
                            stack: error instanceof Error ? error.stack : undefined,
                        });
                        return { ...said('Something went wrong on the server; the log has it'), isError: true };
                    }
                },
            );
        },
    };
}

function said(text: string): { content: { type: 'text'; text: string }[] } {
    return { content: [{ type: 'text', text }] };
}
