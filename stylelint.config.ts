import stylelint, { type Config } from 'stylelint';

const HOVER_RULE = 'news/hover-only-where-it-ends';

/**
 * A touch screen leaves a hover on after the tap, so a style for one goes in a `hover: hover` query, which only a
 * device that can end a hover matches.
 */
const hoverRule = stylelint.createPlugin(
    HOVER_RULE,
    Object.assign(
        (isOn: boolean): ReturnType<stylelint.Rule> =>
            (root, result) => {
                if (!isOn) return;
                root.walkRules(/:hover/v, (rule) => {
                    let above: typeof rule.parent = rule.parent;
                    while (above !== undefined && above.type !== 'root') {
                        if (above.type === 'atrule' && 'params' in above && above.params === '(hover: hover)') return;
                        above = above.parent;
                    }
                    stylelint.utils.report({
                        ruleName: HOVER_RULE,
                        result,
                        node: rule,
                        message: `Put "${rule.selector}" in @media (hover: hover): a touch screen leaves a hover on`,
                    });
                });
            },
        { ruleName: HOVER_RULE, messages: {} },
    ),
);

// stylelint-config-standard, plus the rules below that it leaves off. Stylelint has no preset that turns everything on,
// so each addition is a rule that catches a mistake.
const config: Config = {
    extends: ['stylelint-config-standard'],
    plugins: [hoverRule],
    overrides: [{ files: ['**/*.svelte'], customSyntax: 'postcss-html', extends: ['stylelint-config-html/svelte'] }],
    rules: {
        [HOVER_RULE]: true,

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
