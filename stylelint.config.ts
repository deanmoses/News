import type { Config } from 'stylelint';

// stylelint-config-standard, plus the rules below that it leaves off. Stylelint has no preset that turns everything on,
// so each addition is a rule that catches a mistake.
const config: Config = {
    extends: ['stylelint-config-standard'],
    overrides: [{ files: ['**/*.svelte'], customSyntax: 'postcss-html', extends: ['stylelint-config-html/svelte'] }],
    rules: {
        // Svelte's escape hatch out of component scoping.
        'selector-pseudo-class-no-unknown': [true, { ignorePseudoClasses: ['global'] }],

        // Mistakes a browser drops without a word.
        'color-no-invalid-hex': true,
        'function-no-unknown': true,
        'unit-no-unknown': true,
        'no-unknown-animations': true,
        'selector-no-deprecated': true,
        'function-url-no-scheme-relative': true,

        // Specificity. Component styles are scoped, so they have no need to outrank anything.
        'declaration-no-important': true,
        'selector-max-id': 0,

        // Taste, off since 2026-12-13 for speed of iteration: the order of rules by specificity, which scoped
        // component styles make harmless, and how long a hex colour is written.
        'no-descending-specificity': null,
        'color-hex-length': null,
    },
};

export default config;
