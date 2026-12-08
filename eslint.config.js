// @ts-check
import { fixupPluginRules } from '@eslint/compat';
import js from '@eslint/js';
import prettier from 'eslint-config-prettier/flat';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { fullListReaderBlocks, fullListReaderPaths } from './scripts/eslint-full-list-readers.mjs';

/** Daemon modules (src/<module>/) import each other only through index.ts. */
const daemonModuleImportPatterns = [
  {
    regex: '^@10db/[^/]+/.+',
    message: 'Import a workspace package through its entry point only.',
  },
  // `(?!\\.\\.)` lets tests reach `../../test/fixtures`; only sibling modules are restricted.
  {
    regex: '^\\.\\./(?!\\.\\.)[^/]+/.+',
    message: 'Import another daemon module through its index.ts only.',
  },
];

/**
 * The daemon's watchdog ends a daemon whose main thread is quiet too long
 * (apps/daemon/src/watchdog/AGENTS.md), and the main thread waits on `rmSync` and on
 * `removeLaneTempDir` for as long as the tree takes.
 */
const treeRemovalOnTheMainThread = [
  "CallExpression[callee.name='rmSync']:has(Property[key.name='recursive'])",
  "CallExpression[callee.name='removeLaneTempDir']",
].map((selector) => ({
  selector,
  message:
    'Remove a tree with `rm` from node:fs/promises, a lane temp dir with `removeLaneTempDirAsync`: the main thread waits on the synchronous removal, and a tree a lane, a build or the builder can fill takes longer than the watchdog allows. For a tree only 10db fills, or before the watchdog starts, disable this line and say which.',
}));

const ENUM_RULE = {
  selector: 'TSEnumDeclaration',
  message: 'Use an `as const` object and a derived type.',
};

/**
 * How a harness behaves is the daemon's `HARNESS_TRAITS` table, or an exhaustive switch over `Provider`: a
 * comparison is a branch a new harness silently takes the wrong side of. Off for the single-harness adapter
 * files and for test files; `includes` over a list of harnesses and a harness compared with an `AgentTool`
 * are not caught here, and review checks them.
 */
const DECISION =
  'docs/architecture/decisions/2026-12-07-a-project-chooses-the-harness-for-each-account-it-runs-on.md';
const DAEMON_ADVICE = `Read HARNESS_TRAITS or switch exhaustively; see ${DECISION}.`;
const UI_ADVICE = `Use HARNESS_LABEL, a DTO field or an exhaustive table; see ${DECISION}.`;

/**
 * The `Provider.X` comparison, with the advice for the code it is reported in.
 * @param {string} advice
 */
const harnessComparisonRules = (advice) => [
  {
    selector: "BinaryExpression[operator=/^[!=]==?$/] > MemberExpression[object.name='Provider']",
    message: advice,
  },
];
const HARNESS_COMPARISON_RULES = harnessComparisonRules(DAEMON_ADVICE);
const UI_COMPARISON_RULES = harnessComparisonRules(UI_ADVICE);

/** The same rule for the string literals: the desktop and the daemon name no harness in a comparison. */
/** @param {string} advice */
const harnessLiteralRules = (advice) => [
  {
    selector: 'BinaryExpression[operator=/^[!=]==?$/] > Literal[value=/^(claude|codex)$/]',
    message: `${advice} A tool or binary name that is not a harness disables this line and says so.`,
  },
];
const HARNESS_LITERAL_RULES = harnessLiteralRules(DAEMON_ADVICE);
const UI_LITERAL_RULES = harnessLiteralRules(UI_ADVICE);

/** The daemon's `fetch` ban (the outbound module is the one place that may call it). */
const globalFetchRules = [
  "CallExpression[callee.name='fetch']",
  "MemberExpression[object.name='globalThis'][property.name='fetch']",
  "LogicalExpression > Identifier.right[name='fetch']",
  "AssignmentPattern > Identifier.right[name='fetch']",
  "VariableDeclarator > Identifier.init[name='fetch']",
  "Property > Identifier.value[name='fetch']",
].map((selector) => ({
  selector,
  message:
    'Use `outboundFetch` from the outbound module, or a `fetch` the caller passes in: the global one offers HTTP/2.',
}));

export default defineConfig(
  globalIgnores([
    '**/node_modules/**',
    '**/dist/**',
    'apps/desktop/dist-app/**',
    // The phone app's worker is plain JavaScript that runs in a service worker, not in the app's types.
    'apps/desktop/served-public/**',
    '**/generated/**',
    'apps/daemon/src/sessions/codex-generated/**',
    'packages/db/drizzle/**',
    'apps/desktop/src-tauri/target/**',
    'apps/desktop/src-tauri/resources/**',
    'apps/desktop/src-tauri/binaries/**',
    'apps/desktop/src-tauri/gen/**',
    'tests/repo/fixtures/**',
    'spikes/**',
    'scratch/**',
    '.superpowers/**',
    '.gate/**',
    // Git-ignored dev state: the dev daemon's data and local scratch, and wrangler's local bundles.
    '.dev/**',
    '**/.wrangler/**',
    // 10db's per-checkout folder: the builder's read-only attachments to a task, outside the repo's code.
    '.10db/**',
    // Other checkouts of this repo, each linted on its own branch.
    '.claude/worktrees/**',
  ]),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-import-type-side-effects': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^@10db/[^/]+/.+',
              message: 'Import a workspace package through its entry point only.',
            },
          ],
        },
      ],
      'no-restricted-syntax': ['error', ENUM_RULE, ...UI_COMPARISON_RULES],
    },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/*.cjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node, sourceType: 'commonjs' },
  },
  {
    files: ['apps/desktop/src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat['recommended-latest']],
    plugins: { 'jsx-a11y': fixupPluginRules(jsxA11y) },
    languageOptions: { globals: globals.browser },
    rules: {
      ...jsxA11y.flatConfigs.strict.rules,
      // Repeated from the block above: a later block replaces a rule's options rather than merging them.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^@10db/[^/]+/.+',
              message: 'Import a workspace package through its entry point only.',
            },
          ],
          paths: [
            {
              name: '@10db/contracts',
              importNames: ['providerOf', 'Provider'],
              message:
                "The UI reads an agent's capabilities, never its provider (docs/architecture/decisions/2026-11-12-one-adapter-seam-with-capabilities.md).",
            },
          ],
        },
      ],
      'no-restricted-syntax': ['error', ENUM_RULE, ...UI_COMPARISON_RULES, ...UI_LITERAL_RULES],
    },
  },
  {
    // The conversation kit and Sessions draw what an agent's capabilities say, never what its harness is.
    files: [
      'apps/desktop/src/conversation/**/*.{ts,tsx}',
      'apps/desktop/src/views/sessions/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        ENUM_RULE,
        ...UI_COMPARISON_RULES,
        ...[
          'BinaryExpression[operator=/^[!=]==?$/] > Literal[value=/^(claude|codex)$/]',
          'SwitchCase > Literal.test[value=/^(claude|codex)$/]',
          "CallExpression[callee.property.name='includes'] > Literal[value=/^(claude|codex)$/]",
        ].map((selector) => ({
          selector,
          message: 'The kit reads capabilities, never a harness (sessions UI spec §11).',
        })),
      ],
    },
  },
  {
    // Account settings take an agent's words and sign-in style from `AccountDto.agent`.
    files: ['apps/desktop/src/views/settings/accounts/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        // Repeated: a later block replaces a rule's options rather than merging them.
        ENUM_RULE,
        ...UI_COMPARISON_RULES,
        ...UI_LITERAL_RULES,
        ...[
          "BinaryExpression[operator=/^[!=]==?$/] > MemberExpression[object.name='AccountKind'][property.name='CodexSignin']",
          "BinaryExpression[operator=/^[!=]==?$/] > Literal[value='codex_signin']",
        ].map((selector) => ({
          selector,
          message: "Read the account's `agent` from the daemon, not its kind.",
        })),
      ],
    },
  },
  {
    // The app's shared mutations: a saved answer or setting settles when the daemon accepts it, not when
    // the lists it changed are read again (apps/desktop/AGENTS.md).
    files: [
      'apps/desktop/src/daemon/queries.ts',
      'apps/desktop/src/daemon/people.ts',
      'apps/desktop/src/views/board/batch/use-start-work.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        // Repeated: a later block replaces a rule's options rather than merging them.
        ENUM_RULE,
        ...UI_COMPARISON_RULES,
        ...UI_LITERAL_RULES,
        ...[
          'Property[key.name=/^on(Success|Settled)$/] > ArrowFunctionExpression[expression=true]',
          'Property[key.name=/^on(Success|Settled)$/] > :function[async=true]',
          'Property[key.name=/^on(Success|Settled)$/] > :function > BlockStatement > ReturnStatement[argument]',
        ].map((selector) => ({
          selector,
          message:
            "A mutation's onSuccess/onSettled returns nothing: TanStack Query waits on a returned promise, so a refetch would hold its spinner. Start refetches with `void`.",
        })),
      ],
    },
  },
  {
    files: ['apps/desktop/e2e/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // The daemon's scripts name no harness in a comparison either: they read the traits table.
    files: ['apps/daemon/scripts/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', ENUM_RULE, ...HARNESS_COMPARISON_RULES],
    },
  },
  {
    files: ['apps/daemon/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ENUM_RULE,
        ...treeRemovalOnTheMainThread,
        ...HARNESS_COMPARISON_RULES,
        ...HARNESS_LITERAL_RULES,
      ],
    },
  },
  {
    // The daemon's outbound calls go through `outboundFetch`, which never offers HTTP/2
    // (apps/daemon/src/outbound/AGENTS.md). The fake sessions talk to the daemon's own loopback server.
    files: ['apps/daemon/src/**/*.ts'],
    ignores: ['**/*.test.ts', 'apps/daemon/src/outbound/**', 'apps/daemon/src/sessions/fake-*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ENUM_RULE,
        // Repeated from the block above: a later block replaces a rule's options rather than merging them.
        ...treeRemovalOnTheMainThread,
        ...HARNESS_COMPARISON_RULES,
        ...HARNESS_LITERAL_RULES,
        ...globalFetchRules,
      ],
    },
  },
  {
    // The single-harness adapters are the one place that names a harness (the daemon's sessions/AGENTS.md).
    files: [
      'apps/daemon/src/sessions/claude-*.ts',
      'apps/daemon/src/sessions/codex-*.ts',
      'apps/daemon/src/sessions/full-access.ts',
    ],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ENUM_RULE,
        ...treeRemovalOnTheMainThread,
        ...globalFetchRules,
      ],
    },
  },
  {
    // Test code names the environment of every git it runs: an inherited GIT_DIR (git exports it
    // to hooks) would aim the command at another repository. See tests/git-isolation.setup.ts.
    files: [
      '**/*.test.{ts,tsx}',
      'apps/daemon/test/**/*.ts',
      'apps/desktop/e2e/**/*.ts',
      'tests/repo/src/**/*.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        ENUM_RULE,
        {
          selector:
            "CallExpression[callee.name=/^(execFile|execFileSync|spawn|spawnSync|run)$/][arguments.0.value='git']:not(:has(Property[key.name='env']))",
          message: 'Pass an isolated `env` to git in test code (isolatedGitEnv and the like).',
        },
      ],
    },
  },
  {
    // Daemon modules (src/<module>/) import each other only through index.ts.
    files: ['apps/daemon/src/*/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: daemonModuleImportPatterns }],
    },
  },
  // Engine code reads narrow queries, never the readers that build a whole DTO per row
  // (scripts/eslint-full-list-readers.mjs). These blocks repeat the module patterns above.
  ...fullListReaderBlocks(daemonModuleImportPatterns),
  {
    files: ['apps/daemon/src/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^@10db/[^/]+/.+',
              message: 'Import a workspace package through its entry point only.',
            },
            {
              regex: '^\\./[^/]+/.+',
              message: 'Import a daemon module through its index.ts only.',
            },
          ],
          paths: fullListReaderPaths,
        },
      ],
    },
  },
  prettier,
);
