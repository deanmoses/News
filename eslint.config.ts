import path from 'node:path';
import comments from '@eslint-community/eslint-plugin-eslint-comments';
import js from '@eslint/js';
import json from '@eslint/json';
import vitest from '@vitest/eslint-plugin';
import prettier from 'eslint-config-prettier';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import importX from 'eslint-plugin-import-x';
import node from 'eslint-plugin-n';
import regexp from 'eslint-plugin-regexp';
import svelte from 'eslint-plugin-svelte';
import unicorn from 'eslint-plugin-unicorn';
import type { Linter } from 'eslint';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';
import { compilerOptions } from './web/svelte-options.ts';

// Every plugin's recommended rules are on, so a rule its maintainers add to them arrives with the upgrade. Rules beyond
// that come on only by name (PICKED_RULES, UNICORN_BUG_RULES, the tests block), because the rest of each plugin's
// `all` preset is mostly house style. Plugins whose every rule is about their own subject (svelte, regexp, json,
// eslint-comments) run all of them. Rules come off only in the "turned off" block, each with the reason.

const CODE = ['**/*.ts', '**/*.mjs', '**/*.js', '**/*.svelte'];
// Components, and modules whose `.svelte.` infix lets them use runes.
const SVELTE = ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'];

/** Core and typescript-eslint rules beyond their recommended sets. */
const PICKED_RULES: Record<string, 'error'> = Object.fromEntries(
    [
        // Bugs the type checker cannot see
        'array-callback-return',
        'default-case-last',
        'eqeqeq',
        'guard-for-in',
        'no-caller',
        'no-constructor-return',
        'no-eval',
        'no-extend-native',
        'no-implicit-coercion',
        'no-labels',
        'no-lone-blocks',
        'no-multi-assign',
        'no-new',
        'no-new-func',
        'no-new-wrappers',
        'no-param-reassign',
        'no-promise-executor-return',
        'no-proto',
        'no-return-assign',
        'no-script-url',
        'no-self-compare',
        'no-sequences',
        'no-template-curly-in-string',
        'no-unmodified-loop-condition',
        'no-unreachable-loop',
        'radix',
        'require-atomic-updates',
        'symbol-description',
        '@typescript-eslint/no-unsafe-type-assertion',
        '@typescript-eslint/strict-boolean-expressions',
        '@typescript-eslint/strict-void-return',
        '@typescript-eslint/switch-exhaustiveness-check',
        '@typescript-eslint/require-array-sort-compare',
        '@typescript-eslint/promise-function-async',
        '@typescript-eslint/consistent-return',
        '@typescript-eslint/default-param-last',
        '@typescript-eslint/no-loop-func',
        '@typescript-eslint/no-shadow',

        // Modern equivalents and leftovers, all fixed automatically
        'arrow-body-style',
        'logical-assignment-operators',
        'no-else-return',
        'no-lonely-if',
        'no-nested-ternary',
        'no-object-constructor',
        'no-undef-init',
        'no-unneeded-ternary',
        'no-useless-call',
        'no-useless-computed-key',
        'no-useless-concat',
        'no-useless-rename',
        'no-useless-return',
        'object-shorthand',
        'operator-assignment',
        'prefer-arrow-callback',
        'prefer-exponentiation-operator',
        'prefer-object-has-own',
        'prefer-object-spread',
        'prefer-regex-literals',
        'prefer-template',
        'yoda',

        // TypeScript house style: imports that erase cleanly, and signatures a reader can see
        '@typescript-eslint/consistent-type-exports',
        '@typescript-eslint/consistent-type-imports',
        '@typescript-eslint/explicit-function-return-type',
        '@typescript-eslint/init-declarations',
        '@typescript-eslint/method-signature-style',
        '@typescript-eslint/no-import-type-side-effects',
        '@typescript-eslint/no-unnecessary-qualifier',
        '@typescript-eslint/no-useless-empty-export',
        '@typescript-eslint/parameter-properties',
        '@typescript-eslint/prefer-enum-initializers',
        '@typescript-eslint/prefer-readonly',
    ].map((rule) => [rule, 'error']),
);

/**
 * unicorn's rules that catch bugs but sit outside its `unopinionated` preset, which the code uses. Its other presets
 * add house-style rules, many of which fight Svelte and SvelteKit conventions.
 */
const UNICORN_BUG_RULES: Record<string, 'error'> = Object.fromEntries(
    [
        'no-computed-property-existence-check',
        'no-duplicate-if-branches',
        'no-duplicate-set-values',
        'no-incorrect-query-selector',
        'no-incorrect-template-string-interpolation',
        'no-late-current-target-access',
        'no-late-event-control',
        'no-loop-iterable-mutation',
        'no-mismatched-map-key',
        'no-object-methods-with-collections',
        'no-optional-chaining-on-undeclared-variable',
        'no-return-array-push',
        'no-selector-as-dom-name',
        'no-this-outside-of-class',
        'no-uncalled-method',
        'no-undeclared-class-members',
        'no-unsafe-property-key',
        'no-unsafe-string-replacement',
        'prefer-https',
    ].map((rule) => [`unicorn/${rule}`, 'error']),
);

/** Every rule a plugin exports, for plugins with no `all` preset, minus the ones named in `except`. */
function allRules(
    prefix: string,
    plugin: { rules?: Record<string, unknown> },
    except: string[] = [],
): Record<string, 'error'> {
    return Object.fromEntries(
        Object.keys(plugin.rules ?? {})
            .filter((rule) => !except.includes(rule))
            .map((rule) => [`${prefix}/${rule}`, 'error']),
    );
}

/**
 * The presets with every rule they set to warn raised to error. Some presets warn, and a warning shows yellow in
 * the editor and lets a bare `eslint` run pass, where scripts/lint.sh's --max-warnings 0 fails it.
 */
function asErrors(...presets: (Linter.Config | Linter.Config[])[]): Linter.Config[] {
    return presets.flat().map((preset) => ({
        ...preset,
        rules: Object.fromEntries(Object.entries(preset.rules ?? {}).map(([rule, entry]) => [rule, raise(entry)])),
    }));
}

function raise(entry: Linter.RuleEntry | undefined): Linter.RuleEntry | undefined {
    if (entry === 'warn' || entry === 1) {
        return 'error';
    }
    if (!Array.isArray(entry) || (entry[0] !== 'warn' && entry[0] !== 1)) {
        return entry;
    }
    const options: unknown[] = entry.slice(1);
    return ['error', ...options];
}

/** A group of imports one side of the repo may not make, for `no-restricted-imports`. */
interface Forbidden {
    group: string[];
    message: string;
}

const WORKER_CODE: Forbidden[] = [
    {
        group: ['@news/api', '@news/api/*', '**/api/src', '**/api/src/**'],
        message: 'Put the shape in shared/ and have the Worker map to it.',
    },
    {
        group: ['drizzle-orm', 'drizzle-orm/*'],
        message: 'Database types stay in the Worker; put the response shape in shared/.',
    },
];

const WEB_CODE: Forbidden = {
    group: ['@news/web', '@news/web/*', '**/web/src', '**/web/src/**'],
    message: 'Move what both sides need into shared/.',
};

/** What makes a value of each member of a list, of which D1 takes a hundred in a statement. */
const LONG_LISTS = [
    {
        name: 'drizzle-orm',
        importNames: ['inArray', 'notInArray'],
        message: 'Use isAmong() of api/src/db/lists.ts, which takes a list of any length.',
    },
];

/** The tables that hold the settings and the record of changes to them, as api/src/db/schema.ts exports them. */
const SETTINGS_TABLES = '/^(?:aboutUser|follow|settingsChange|source|userDislike|userLike)$/';
const SETTINGS_WRITE =
    'The settings change only through changeSettings() in api/src/settings/save.ts, which keeps two changes at once from undoing each other. Give it the statement, made with the `write` it hands you.';

/**
 * A write to a settings table that is not made with changeSettings()'s `write`, whether the table is named bare or as
 * `schema.follow`. `source` also holds what the pipeline keeps of each feed, which is no setting, so an update of it
 * is refused only when it sets a column that is one.
 */
const SETTINGS_WRITES = ['arguments.0.name', 'arguments.0.property.name'].flatMap((table) => [
    `CallExpression[callee.property.name=/^(?:insert|delete)$/][callee.object.name!="write"][${table}=${SETTINGS_TABLES}]`,
    `CallExpression[callee.property.name="update"][callee.object.name!="write"][${table}=${SETTINGS_TABLES}][${table}!="source"]`,
    `CallExpression[callee.property.name="set"][callee.object.callee.property.name="update"][callee.object.callee.object.name!="write"][callee.object.${table}="source"] Property[key.name=/^(?:applePodcastsId|cadence|feedUrl|kind|name)$/]`,
]);

export default defineConfig(
    includeIgnoreFile(path.resolve(import.meta.dirname, '.gitignore')),
    // Generated: Wrangler's types, drizzle-kit's migration snapshots and the lockfile.
    { ignores: ['api/worker-configuration.d.ts', 'api/migrations/meta/', 'package-lock.json'] },
    {
        linterOptions: {
            reportUnusedDisableDirectives: 'error',
            reportUnusedInlineConfigs: 'error',
        },
    },

    {
        name: 'code',
        files: CODE,
        extends: asErrors(
            js.configs.recommended,
            ts.configs.strictTypeChecked,
            ts.configs.stylisticTypeChecked,
            unicorn.configs.unopinionated,
            regexp.configs.all,
        ),
        plugins: { '@eslint-community/eslint-comments': comments },
        rules: {
            // No `all` preset for eslint-comments; no-use and no-restricted-disable are lists to fill in, not checks.
            ...allRules('@eslint-community/eslint-comments', comments, ['no-use', 'no-restricted-disable']),
            ...PICKED_RULES,
            ...UNICORN_BUG_RULES,
            // Naming a field is how `{ dropped, ...rest }` leaves it out.
            '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
        },
        languageOptions: {
            parserOptions: {
                // Each file is checked against its nearest tsconfig.json: the Worker, its tests, or the Node side.
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
                // One project service serves every file, and it reloads every project whenever this list differs from
                // the previous file's. So it is set here, for .ts and .svelte files alike, rather than in the svelte
                // block below: there, a run alternating between the two kinds rebuilt the web app's whole program on
                // every switch, which was most of the lint's time.
                extraFileExtensions: ['.svelte'],
            },
        },
    },

    {
        name: 'svelte',
        files: SVELTE,
        extends: asErrors(svelte.configs['flat/all']),
        languageOptions: {
            parserOptions: {
                // The <script lang="ts"> inside a component goes to the TypeScript parser, with the type information
                // the `code` block sets up.
                parser: ts.parser,
                svelteConfig: { compilerOptions },
            },
        },
        rules: {
            // The preset's default wants no `lang` at all; every script here is TypeScript.
            'svelte/block-lang': ['error', { script: 'ts' }],
            // What MaintenancePage.svelte styles in the pages it frames, which the rule cannot see from a page.
            'svelte/no-unused-class-name': ['error', { allowedClassNames: ['bad', 'inline', 'meta', 'rows'] }],
        },
    },

    {
        name: 'node',
        files: ['*.ts', 'scripts/**/*.ts', 'api/*.ts', 'api/scripts/**/*.ts', 'web/*.ts', 'shared/*.ts'],
        extends: asErrors(node.configs['flat/recommended']),
        languageOptions: { globals: globals.node },
    },
    {
        name: 'worker',
        files: ['api/src/**/*.ts', 'api/test/**/*.ts'],
        languageOptions: { globals: globals.serviceworker },
    },
    {
        name: 'web',
        files: ['web/src/**/*'],
        languageOptions: { globals: globals.browser },
    },
    // The web app sees the Worker only through its HTTP responses, whose shapes live in shared/. A table's row type
    // reaching it would tie the pages to column names the Worker is free to change. Finer layers inside each side get
    // their own blocks here once the code has them.
    {
        name: 'web imports no worker code',
        files: ['web/src/**/*'],
        rules: { 'no-restricted-imports': ['error', { patterns: WORKER_CODE }] },
    },
    {
        name: 'worker imports no web code',
        files: ['api/**/*.ts'],
        rules: { 'no-restricted-imports': ['error', { paths: LONG_LISTS, patterns: [WEB_CODE] }] },
    },
    {
        name: 'outside sites are asked only through askSite()',
        files: ['api/src/**/*.ts'],
        ignores: ['api/src/pipeline/http.ts'],
        rules: {
            'no-restricted-globals': [
                'error',
                {
                    name: 'fetch',
                    message:
                        'Use askSite() of api/src/pipeline/http.ts, which says who asks, and limits the time and the size.',
                },
            ],
        },
    },
    {
        name: 'settings change only through changeSettings()',
        files: ['api/src/**/*.ts'],
        ignores: ['api/src/settings/save.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                ...SETTINGS_WRITES.map((selector) => ({ selector, message: SETTINGS_WRITE })),
            ],
        },
    },
    {
        // How the import-x rules below find what an import names, in one place: ESLint merges settings across blocks
        // but replaces an array whole, so a resolver set in a later block would silently override an earlier one.
        name: 'import-x resolves as TypeScript does',
        files: ['**/*.ts', '**/*.js', '**/*.svelte'],
        settings: {
            // Without these the plugin follows only .js imports and resolves only by the full file name: a cycle
            // through a .ts file goes unseen, and so does the web app's extensionless import into another workspace,
            // since no-relative-packages passes an import it cannot resolve.
            'import-x/extensions': ['.ts', '.js', '.mjs'],
            'import-x/resolver-next': [
                createTypeScriptImportResolver({
                    project: ['.', 'api', 'api/src', 'api/test', 'shared', 'web'],
                    // Many projects is the layout, not a mistake to warn about on every run.
                    noWarnOnMultipleProjects: true,
                }),
            ],
        },
    },
    {
        // A cycle between modules is a layering bug the rules above cannot see when it stays inside one layer.
        name: 'no import cycles',
        files: ['api/**/*.ts', 'shared/src/**/*.ts', 'web/src/**/*.ts'],
        plugins: { 'import-x': importX },
        // The rule reads each import with the linted file's parser, which for a .svelte.ts store is Svelte's, and that
        // cannot read a plain .ts module's generics
        settings: { 'import-x/parsers': { '@typescript-eslint/parser': ['.ts'] } },
        rules: { 'import-x/no-cycle': 'error' },
    },
    {
        // A workspace reaches another only through that package's exports, which say what it offers the rest of the repo
        // and let knip see the dependency. This config is the exception, being where the root's tooling and the app's
        // meet: the lint reads the app's Svelte config.
        name: 'workspaces import each other by package name',
        files: ['**/*.ts', '**/*.js', '**/*.svelte'],
        ignores: ['eslint.config.ts'],
        plugins: { 'import-x': importX },
        rules: { 'import-x/no-relative-packages': 'error' },
    },
    {
        // Runs in both the Worker and the browser, so anything tied to one of them, Node included, breaks the other.
        name: 'shared imports only what runs everywhere',
        files: ['shared/src/**/*'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            regex: String.raw`^(?!\.{1,2}/|valibot$|vitest$)`,
                            message: 'shared/ runs in the Worker and the browser alike; keep it to valibot.',
                        },
                        {
                            group: ['**/api/**', '**/web/**'],
                            message: 'shared/ is what the Worker and the web app both import; it imports neither.',
                        },
                    ],
                },
            ],
        },
    },
    {
        name: 'tests',
        files: ['api/test/**/*.ts', 'web/src/**/*.test.ts', 'web/src/testing/**/*.ts', 'shared/src/**/*.test.ts'],
        // The recommended set plus the rules below, the same as the gallery project's. Vitest's `all` preset is mostly
        // test-structure opinion, such as banning beforeAll and afterEach outright.
        extends: asErrors(vitest.configs.recommended),
        // Lets prefer-describe-function-title resolve a describe title through the type checker.
        settings: { vitest: { typecheck: true } },
        rules: {
            // Weak assertions that pass when they shouldn't
            'vitest/require-to-throw-message': 'error',
            'vitest/prefer-called-with': 'error',
            'vitest/no-test-return-statement': 'error',
            'vitest/no-conditional-in-test': 'error',

            // Vitest runtime errors, caught at lint time instead
            'vitest/hoisted-apis-on-top': 'error',
            'vitest/require-awaited-expect-poll': 'error',

            // Mocking correctness
            'vitest/prefer-spy-on': 'error',
            'vitest/prefer-vi-mocked': 'error',
            'vitest/prefer-mock-promise-shorthand': 'error',
            'vitest/prefer-mock-return-shorthand': 'error',
            'vitest/require-mock-type-parameters': 'error',
            'vitest/prefer-import-in-mock': 'error',
            'vitest/prefer-called-once': 'error',
            'vitest/prefer-expect-resolves': 'error',
            'vitest/no-duplicate-hooks': 'error',

            // Matchers that produce a useful diff on failure
            'vitest/prefer-equality-matcher': 'error',
            'vitest/prefer-comparison-matcher': 'error',
            'vitest/prefer-to-be': 'error',
            'vitest/prefer-to-contain': 'error',
            'vitest/prefer-to-have-length': 'error',
            'vitest/prefer-strict-equal': 'error',
            'vitest/prefer-strict-boolean-matchers': 'error',
            'vitest/prefer-expect-type-of': 'error',

            // Typos and leftovers
            'vitest/no-alias-methods': 'error',
            'vitest/no-test-prefixes': 'error',
            'vitest/prefer-todo': 'error',

            // Naming and imports: globals are off, so a bare `describe` would be undefined at runtime.
            'vitest/consistent-test-it': 'error',
            'vitest/consistent-test-filename': 'error',
            'vitest/prefer-describe-function-title': 'error',
            'vitest/prefer-importing-vitest-globals': 'error',
            'vitest/consistent-vitest-vi': 'error',

            // Structure: no conditionally defined tests, no callback-style async, hooks first and in lifecycle order.
            'vitest/no-conditional-tests': 'error',
            'vitest/no-done-callback': 'error',
            'vitest/prefer-hooks-on-top': 'error',
            'vitest/prefer-hooks-in-order': 'error',
            'vitest/max-nested-describe': 'error',
            'vitest/prefer-each': 'error',
            'vitest/consistent-each-for': 'error',
            'vitest/require-hook': 'error',
            'vitest/require-top-level-describe': 'error',
            'vitest/padding-around-all': 'error',

            // Snapshots small enough to review, and named when a test takes more than one.
            'vitest/no-large-snapshots': 'error',
            'vitest/prefer-snapshot-hint': 'error',

            // The vitest variant also understands `expect(obj.method)`.
            '@typescript-eslint/unbound-method': 'off',
            'vitest/unbound-method': 'error',
            // Asymmetric matchers such as expect.any(String) are typed any, and an expected object is where they belong.
            '@typescript-eslint/no-unsafe-assignment': 'off',
            // A test hands the code what the types forbid on purpose: a status outside the enum, a load event with
            // only the params the load reads.
            '@typescript-eslint/no-unsafe-type-assertion': 'off',
            // A one-line callback in a table of cases shows its type in its body; named functions still declare theirs.
            '@typescript-eslint/explicit-function-return-type': ['error', { allowExpressions: true }],
        },
    },
    {
        name: 'json',
        files: ['**/*.json', '**/*.jsonc'],
        plugins: { json },
        language: 'json/json',
        rules: {
            ...allRules('json', json),
            // Key order is the reader's: name and scripts first in package.json, compilerOptions before include.
            'json/sort-keys': 'off',
        },
    },
    {
        // JSON with comments and trailing commas: tsconfigs, wrangler.jsonc, the linters' own configs and VS Code's.
        name: 'jsonc',
        files: ['**/*.jsonc', '**/tsconfig*.json', '.vscode/*.json'],
        language: 'json/jsonc',
        languageOptions: { allowTrailingCommas: true },
    },

    {
        name: 'house style',
        files: CODE,
        rules: {
            // One declaration per statement, as in typescript-eslint's own code.
            'one-var': ['error', 'never'],
            // Function declarations, with arrows for callbacks and one-liners.
            'func-style': ['error', 'declaration', { allowArrowFunctions: true }],
            // Files read top down: the entry point first, the helpers it calls below. Hoisted functions and constants
            // Read inside functions are safe; a use before definition in the same scope is still an error.
            '@typescript-eslint/no-use-before-define': [
                'error',
                { functions: false, classes: true, variables: false, enums: true, typedefs: false },
            ],
            // A number prints the same way everywhere, so it needs no String(). The strict preset's other refusals
            // stand: null, undefined, booleans and objects in a template string are usually a bug.
            '@typescript-eslint/restrict-template-expressions': [
                'error',
                {
                    allowAny: false,
                    allowBoolean: false,
                    allowNever: false,
                    allowNullish: false,
                    allowNumber: true,
                    allowRegExp: false,
                },
            ],
            // Property names are API: `q` in a search response, `x` and `y` in a JWK. `_` names a parameter that is
            // there only to reach the next one.
            'id-length': ['error', { properties: 'never', exceptions: ['_'] }],
            // Keeps member order inside one import sorted; the order of import lines is left alone.
            'sort-imports': ['error', { ignoreDeclarationSort: true }],
            '@typescript-eslint/naming-convention': [
                'error',
                { selector: 'default', format: ['camelCase'] },
                { selector: 'parameter', format: ['camelCase'], leadingUnderscore: 'allow' },
                { selector: 'import', format: ['camelCase', 'PascalCase'] },
                // Module constants in UPPER_CASE; destructured classes in PascalCase.
                { selector: 'variable', modifiers: ['const'], format: ['camelCase', 'UPPER_CASE', 'PascalCase'] },
                { selector: 'typeLike', format: ['PascalCase'] },
                // Properties that mirror a format we don't own: Worker bindings and secrets (UPPER_CASE by Cloudflare
                // convention), D1 rows (SQL column names) and the model API's JSON (snake_case).
                {
                    selector: ['typeProperty', 'objectLiteralProperty'],
                    format: ['camelCase', 'UPPER_CASE', 'snake_case'],
                },
                // HTTP headers, cookie names and other keys that are someone else's wire format.
                { selector: ['objectLiteralProperty', 'typeProperty'], modifiers: ['requiresQuotes'], format: null },
                // Hono names the two slots of its environment type in PascalCase.
                {
                    selector: 'typeProperty',
                    filter: { regex: '^(Bindings|Variables)$', match: true },
                    format: ['PascalCase'],
                },
            ],
        },
    },
    {
        // JavaScript has no syntax for a return type; JSDoc carries it.
        name: 'javascript',
        files: ['**/*.js', '**/*.mjs'],
        rules: { '@typescript-eslint/explicit-function-return-type': 'off' },
    },
    {
        name: 'test setup',
        files: ['api/test/setup.ts'],
        rules: {
            // Hooks here sit at the top level so that they run around every test in every file.
            'vitest/require-top-level-describe': 'off',
        },
    },
    {
        name: 'turned off',
        files: CODE,
        rules: {
            // With promise-function-async, every function that returns a promise is async, so one with nothing to
            // await is deliberate.
            '@typescript-eslint/require-await': 'off',
            // A copy of @typescript-eslint/require-array-sort-compare, which is on, without type information: it cannot
            // tell a string array, whose default sort is the one wanted, from a number array.
            'unicorn/require-array-sort-compare': 'off',
            // Deprecated in favour of no-navigation-without-resolve.
            'svelte/no-navigation-without-base': 'off',
            // {@const} is how a value derived inside an {#each} block gets a name; the rule is the preset's taste, not a check.
            'svelte/no-at-const-tags': 'off',
            // The app has no base path, so resolve() would add nothing to an href, and the same goes for goto().
            'svelte/no-navigation-without-resolve': 'off',
            'svelte/no-goto-without-base': 'off',
            // A style directive is how a dynamic size or position reaches an element; there is no class for a value
            // computed at runtime.
            'svelte/no-inline-styles': 'off',
            // Prefers the element's tag over its class in a selector. A class says what the element is for; the tag
            // says what it happens to be.
            'svelte/consistent-selector-style': 'off',
            // Every browser the app supports opens target="_blank" without an opener, and the Worker's referrer policy
            // already keeps the site's name from where a link goes.
            'svelte/no-target-blank': 'off',
        },
    },
    {
        // Rules that hold one way of writing something and catch no mistake. Moses turned them off on 2026-12-13 to
        // make iteration faster: each cost a round of fixes per feature and changed nothing a user would notice.
        // What catches bugs stays on: the typed rules, unused code, import boundaries, the test-correctness rules.
        name: 'taste, off for speed',
        files: CODE,
        rules: {
            'unicorn/prefer-ternary': 'off',
            'unicorn/no-useless-undefined': 'off',
            'unicorn/prefer-global-this': 'off',
            'unicorn/no-array-reduce': 'off',
            'unicorn/no-negated-condition': 'off',
            'unicorn/prefer-response-static-json': 'off',
            'regexp/sort-character-class-elements': 'off',
            'regexp/sort-alternatives': 'off',
            'regexp/sort-flags': 'off',
            'regexp/letter-case': 'off',
            'regexp/prefer-named-capture-group': 'off',
            // It wants `\x26` where unicorn/prefer-unicode-code-point-escapes wants `\u{26}`, so no escape passed both.
            'regexp/hexadecimal-escape': 'off',
            'svelte/sort-attributes': 'off',
            'svelte/require-optimized-style-attribute': 'off',
            'sort-imports': 'off',
            'one-var': 'off',
            'func-style': 'off',
            'id-length': 'off',
            // Inference gives every function a return type, and the type check holds it.
            '@typescript-eslint/explicit-function-return-type': 'off',
            'vitest/padding-around-all': 'off',
            'vitest/prefer-hooks-on-top': 'off',
            'vitest/prefer-hooks-in-order': 'off',
            'vitest/prefer-each': 'off',
            'vitest/prefer-describe-function-title': 'off',
            'vitest/require-top-level-describe': 'off',
            'vitest/require-hook': 'off',
        },
    },

    // Last, so formatting is Prettier's alone.
    { files: CODE, extends: [prettier] },
    { files: SVELTE, extends: [svelte.configs['flat/prettier']] },
);
