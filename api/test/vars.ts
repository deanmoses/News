/** The Worker's secrets and local origins for every test, in place of api/.dev.vars. */
export const TEST_VARS = {
    SESSION_SECRET: 'test-session-secret',
    ANTHROPIC_API_KEY: 'test-anthropic-key',
    LOCAL_ORIGINS: 'http://localhost:8787,http://localhost:5173',
};
