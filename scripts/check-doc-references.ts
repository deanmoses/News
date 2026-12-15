// Fails when a doc names a file or an npm script that is not there, or when code names a doc that is not. The docs are
// read by Claude, which takes a path in one at its word, so a file moved or renamed has to take its mentions along.
//
// What counts as a name, in markdown:
// - a path in backticks from the repository's root (`api/src/index.ts`), and the target of a relative link. One with a
//   `<placeholder>` or a `*` in it is skipped, and so is one git ignores.
// - a file name alone (`prompt.ts`), which is of a file beside the doc or in a folder the doc names.
// - the `paths` of a rule in .claude/rules/, each of which has to match a file, or the rule would never load.
// - `npm run <script>`, in the workspace `--workspace` gives, or in any when it gives none.
// In any other file: the path of a doc from the root, such as docs/operations.md.
//
// Usage: node scripts/check-doc-references.ts

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as valibot from 'valibot';

const ROOT = path.resolve(import.meta.dirname, '..');
const WORKSPACES = ['api', 'web', 'shared'];
const MANIFEST = valibot.pipe(
    valibot.string(),
    valibot.parseJson(),
    valibot.object({ scripts: valibot.optional(valibot.record(valibot.string(), valibot.string()), {}) }),
);

/** A path with no folder in it is taken for a file beside the doc only when it ends in one of these. */
const CODE_FILE = /^[\w.\-]+\.(?:css|md|sh|svelte|ts|yml)$/v;

function git(...args: string[]): string[] {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })
        .split('\n')
        .filter((line) => line !== '');
}

function isIgnored(file: string): boolean {
    try {
        execFileSync('git', ['check-ignore', '--quiet', file], { cwd: ROOT });
        return true;
    } catch {
        return false;
    }
}

function scriptsOf(workspace: string): Set<string> {
    const manifest = readFileSync(path.join(ROOT, workspace, 'package.json'), 'utf8');
    return new Set(Object.keys(valibot.parse(MANIFEST, manifest).scripts));
}

const files = git('ls-files', '--cached', '--others', '--exclude-standard').filter((file) =>
    existsSync(path.join(ROOT, file)),
);
const topLevel = new Set(files.map((file) => file.split('/', 1)[0]));
const scripts = new Map(['.', ...WORKSPACES].map((workspace) => [workspace, scriptsOf(workspace)]));

/** Whether `name`, found in the doc at `doc`, is a file or folder from the root, beside the doc or in a folder it names. */
function isThere(name: string, text: string, doc: string): boolean {
    const beside = path.join(path.dirname(doc), name);
    return (
        [name, beside].some((file) => existsSync(path.join(ROOT, file)) || isIgnored(file)) ||
        files.some((file) => path.basename(file) === name && text.includes(`${path.dirname(file)}/`))
    );
}

/** The patterns under `paths` in a rule's frontmatter that match no file. */
function idlePatterns(text: string): string[] {
    const [before, frontmatter = ''] = text.split('---\n', 2);
    if (before !== '') {
        return [];
    }
    return [...frontmatter.matchAll(/^ +- '(?<pattern>[^'\n]+)'$/gmv)]
        .map(({ groups }) => groups?.['pattern'] ?? '')
        .filter((pattern) => files.every((file) => !path.matchesGlob(file, pattern)))
        .map((pattern) => `no file matches: ${pattern}`);
}

function missingPaths(text: string, doc: string): string[] {
    const quoted = [...text.matchAll(/`(?<name>[^`\s]+)`/gv)]
        .map(({ groups }) => groups?.['name'] ?? '')
        .filter((name) => !/[*<>]/v.test(name))
        .filter((name) => (name.includes('/') ? topLevel.has(name.split('/', 1)[0] ?? '') : CODE_FILE.test(name)));
    const linked = [...text.matchAll(/\]\((?<name>[^\s\)#:]+)(?:#[^\s\)]*)?\)/gv)].map(
        ({ groups }) => groups?.['name'] ?? '',
    );
    return [...quoted, ...linked].filter((name) => !isThere(name, text, doc)).map((name) => `no such file: ${name}`);
}

function missingScripts(text: string): string[] {
    return [...text.matchAll(/npm run (?<script>[\w:\-]+)(?: --workspace (?<workspace>\w+))?/gv)].flatMap(
        ({ groups }) => {
            const { script = '', workspace } = groups ?? {};
            const among = workspace === undefined ? [...scripts.values()] : [scripts.get(workspace)];
            return among.some((names) => names?.has(script) === true)
                ? []
                : [`no such npm script: ${script}${workspace === undefined ? '' : ` in ${workspace}`}`];
        },
    );
}

function missingDocs(text: string): string[] {
    return [
        ...text.matchAll(
            /(?<![\w.\/\-])(?<name>(?:[\w.\-]+\/)*(?:CLAUDE|README|SKILL)\.md|(?:docs|\.claude\/rules)\/[\w\-]+\.md)/gv,
        ),
    ]
        .map(({ groups }) => groups?.['name'] ?? '')
        .filter((name) => !existsSync(path.join(ROOT, name)))
        .map((name) => `no such doc: ${name}`);
}

const problems = files
    .filter((file) => /\.(?:jsonc?|md|sh|svelte|ts|yml)$/v.test(file) && !/migrations\/|package-lock/v.test(file))
    .flatMap((file) => {
        const text = readFileSync(path.join(ROOT, file), 'utf8');
        const found = file.endsWith('.md')
            ? [...missingPaths(text, file), ...missingScripts(text), ...idlePatterns(text)]
            : missingDocs(text);
        return [...new Set(found)].map((problem) => `${file}: ${problem}`);
    });

if (problems.length > 0) {
    console.error(problems.join('\n'));
    process.exitCode = 1;
}
