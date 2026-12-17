import { introspectWorkflow } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { vi } from 'vitest';

// Workflows go on beside the test that starts them, and after it: one left going asks the next test's sites and model,
// and writes to its database. So one starts only in a test that watches it.

const held = new Map<Workflow, { mockRestore: () => void }>();

/** Has nothing come of starting a workflow, though whoever starts one is told that it did. */
export function holdWorkflows(): void {
    for (const workflow of [env.PIPELINE, env.TRIAL]) {
        held.set(workflow, vi.spyOn(workflow, 'create'));
        vi.mocked(workflow.create, { partial: true }).mockResolvedValue({ id: 'held' });
    }
}

/** Lets `workflow` start for the rest of the test, which is to see each instance to its end. */
export async function watch(workflow: Workflow): ReturnType<typeof introspectWorkflow> {
    held.get(workflow)?.mockRestore();
    held.delete(workflow);
    return introspectWorkflow(workflow);
}
