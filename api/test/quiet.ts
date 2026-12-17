// workerd reports every error that a workflow's step throws as uncaught, though the workflow goes on to deal with it, and
// Vitest has no setting that leaves out what workerd prints. So what the tests make fail on purpose is left out here, by
// its words, and any other error is still printed.

const EXPECTED = [
    // Runs that are kept from going on, or from grouping, by another.
    /(?:ada|grace|hedy) has another run going$/v,
    /Another run is grouping$/v,
    // Runs that a test wrote a row of, and never started.
    /Engine was never started$/v,
    /instance\.not_found$/v,
    // What tests have the model, the database and a step say.
    /Anthropic answered 401: invalid x-api-key$/v,
    /the database is away$/v,
    /a fault$/v,
];

/** The tests' secrets are in test/vars.ts, which is not where this looks for them. */
const SECRETS = '[vpw:warn] Missing required secrets: SESSION_SECRET, ANTHROPIC_API_KEY.';

function isExpected(text: string): boolean {
    const [first = ''] = text.split('\n', 1);
    return (
        first.includes(SECRETS) ||
        (first.startsWith('uncaught exception; ') && EXPECTED.some((expected) => expected.test(first)))
    );
}

/** Vitest calls this once before the tests, in its own process, and what it answers once after them. */
export default function quiet(): () => void {
    const { stdout } = process;
    const write = stdout.write.bind(stdout);
    stdout.write = new Proxy(write, {
        apply: (target, self, args: Parameters<typeof write>) =>
            (typeof args[0] === 'string' && isExpected(args[0])) || Reflect.apply(target, self, args),
    });
    return () => {
        stdout.write = write;
    };
}
