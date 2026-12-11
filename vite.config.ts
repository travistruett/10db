import { defineConfig } from 'vite-plus';

const DECISION =
  'docs/architecture/decisions/2026-12-07-a-project-chooses-the-harness-for-each-account-it-runs-on.md';
const DAEMON_ADVICE = `Read HARNESS_TRAITS or switch exhaustively; see ${DECISION}. A tool or binary name that is not a harness disables this line and says so.`;
const UI_ADVICE = `Use HARNESS_LABEL, a DTO field or an exhaustive table; see ${DECISION}. A tool or binary name that is not a harness disables this line and says so.`;

const WORKSPACE_PACKAGE_DEEP_IMPORT = {
  regex: '^@10db/[^/]+/.+',
  message: 'Import a workspace package through its entry point only.',
};

/** Test code, which has its own looser rules. */
const TEST_FILES = [
  '**/*.test.{ts,tsx}',
  'apps/daemon/test/**/*.ts',
  'apps/desktop/e2e/**/*.ts',
  'tests/repo/src/**/*.ts',
];

/** Files whose Provider and harness-name comparisons are the adapters' own business. */
const SINGLE_HARNESS_ADAPTERS = [
  'apps/daemon/src/sessions/claude-*.ts',
  'apps/daemon/src/sessions/codex-*.ts',
  'apps/daemon/src/sessions/full-access.ts',
];

/** The type-aware rules, which have nothing to read in a file with no types. */
const JS_FILES_OFF = {
  'typescript/await-thenable': 'off',
  'typescript/consistent-return': 'off',
  'typescript/consistent-type-exports': 'off',
  'typescript/no-array-delete': 'off',
  'typescript/no-base-to-string': 'off',
  'typescript/no-confusing-void-expression': 'off',
  'typescript/no-deprecated': 'off',
  'typescript/no-duplicate-type-constituents': 'off',
  'typescript/no-floating-promises': 'off',
  'typescript/no-for-in-array': 'off',
  'typescript/no-generated-empty-object-type': 'off',
  'typescript/no-implied-eval': 'off',
  'typescript/no-meaningless-void-operator': 'off',
  'typescript/no-misused-promises': 'off',
  'typescript/no-misused-spread': 'off',
  'typescript/no-mixed-enums': 'off',
  'typescript/no-redundant-type-constituents': 'off',
  'typescript/no-unnecessary-boolean-literal-compare': 'off',
  'typescript/no-unnecessary-condition': 'off',
  'typescript/no-unnecessary-qualifier': 'off',
  'typescript/no-unnecessary-template-expression': 'off',
  'typescript/no-unnecessary-type-arguments': 'off',
  'typescript/no-unnecessary-type-assertion': 'off',
  'typescript/no-unnecessary-type-conversion': 'off',
  'typescript/no-unnecessary-type-parameters': 'off',
  'typescript/no-unsafe-argument': 'off',
  'typescript/no-unsafe-assignment': 'off',
  'typescript/no-unsafe-call': 'off',
  'typescript/no-unsafe-enum-assignment': 'off',
  'typescript/no-unsafe-enum-comparison': 'off',
  'typescript/no-unsafe-member-access': 'off',
  'typescript/no-unsafe-return': 'off',
  'typescript/no-unsafe-type-assertion': 'off',
  'typescript/no-unsafe-unary-minus': 'off',
  'typescript/no-useless-default-assignment': 'off',
  'typescript/non-nullable-type-assertion-style': 'off',
  'typescript/only-throw-error': 'off',
  'typescript/prefer-find': 'off',
  'typescript/prefer-includes': 'off',
  'typescript/prefer-nullish-coalescing': 'off',
  'typescript/prefer-promise-reject-errors': 'off',
  'typescript/prefer-readonly': 'off',
  'typescript/prefer-readonly-parameter-types': 'off',
  'typescript/prefer-reduce-type-parameter': 'off',
  'typescript/prefer-regexp-exec': 'off',
  'typescript/prefer-return-this-type': 'off',
  'typescript/prefer-string-starts-ends-with': 'off',
  'typescript/promise-function-async': 'off',
  'typescript/related-getter-setter-pairs': 'off',
  'typescript/require-array-sort-compare': 'off',
  'typescript/require-await': 'off',
  'typescript/restrict-plus-operands': 'off',
  'typescript/restrict-template-expressions': 'off',
  'typescript/return-await': 'off',
  'typescript/strict-boolean-expressions': 'off',
  'typescript/strict-void-return': 'off',
  'typescript/switch-exhaustiveness-check': 'off',
  'typescript/unbound-method': 'off',
  'typescript/use-unknown-in-catch-callback-variable': 'off',
} as const;

/**
 * What a cached check reads, by glob alone (the tool's own read tracking is off: the glob already covers the
 * tree, and tracking made a first run cost about 20 CPU-s more): every file in the repo that is committed or
 * could be, and nothing a run writes or another checkout owns. The lockfile and every manifest, tsconfig, lint config and the rule
 * plugin in tools/lint-plugin/ are inside it, so a change to any of them is a cache miss. The tools'
 * own files under node_modules are covered by the lockfile.
 */
const CHECK_INPUTS = [
  { pattern: '**', base: 'workspace' },
  '!**/node_modules/**',
  '!.git/**',
  '!.gate/**',
  '!.dev/**',
  '!.10db/**',
  '!.claude/worktrees/**',
  '!scratch/**',
  '!**/dist/**',
  '!apps/desktop/dist-app/**',
  '!apps/desktop/src-tauri/target/**',
  '!**/.wrangler/**',
  // A file a sandbox cannot read (an env file) would fail every task that lists it; none is code.
  '!**/.env*',
] as const;

/**
 * What else decides a result and is not a file's content: scripts/tree-key.mjs's key (the index, modes and
 * links, which check-changed, the gate and `pnpm lint` pass), whether this is a sandbox (the gitleaks and
 * hook tests skip there) and whether it is CI.
 */
const CACHE_ENV = ['TENDB_TREE_KEY', 'TENDB_SANDBOX', 'CI'];

/** The core budget's variables (apps/daemon/src/sandbox/core-budget.ts) reach the tools but are no cache key. */
const BUDGET_ENV = [
  'RAYON_NUM_THREADS',
  'TMPDIR',
  'TENDB_CORE_BUDGET',
  'VITEST_MAX_WORKERS',
  'PYTEST_XDIST_AUTO_NUM_WORKERS',
  'GOMAXPROCS',
  'CARGO_BUILD_JOBS',
  'RUST_TEST_THREADS',
];

export default defineConfig({
  run: {
    // CI starts from a clean checkout, so a cache there could only hide a run; locally the cache is
    // node_modules/.vite/task-cache of the checkout, so each worktree has its own.
    cache: { tasks: !process.env['CI'] && Boolean(process.env['TENDB_TREE_KEY']), scripts: false },
    tasks: {
      // The whole-repo lint with types: `vp run check` replays it when nothing it reads changed.
      check: {
        command: 'vp check --no-fmt --deny-warnings',
        cache: { input: [...CHECK_INPUTS], env: CACHE_ENV, untrackedEnv: BUDGET_ENV },
      },
      knip: {
        command: 'knip',
        cache: { input: [...CHECK_INPUTS], env: CACHE_ENV, untrackedEnv: BUDGET_ENV },
      },
      // tests/repo reads git state and docs across the repo, so its inputs are the whole tree.
      // The tests spawn git, mise and pnpm and read the contributor's PATH and HOME, so the run keeps the
      // whole environment (a task otherwise gets a clean one); none of it is part of the cache key.
      'repo-tests': {
        command: 'vitest run tests/repo/',
        cache: { input: [...CHECK_INPUTS], env: CACHE_ENV, untrackedEnv: ['*'] },
      },
    },
  },
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
      denyWarnings: true,
      reportUnusedDisableDirectives: 'error',
    },
    plugins: ['typescript'],
    categories: { correctness: 'off' },
    env: { builtin: true },
    jsPlugins: ['./tools/lint-plugin/index.ts'],
    ignorePatterns: [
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
    ],
    rules: {
      'constructor-super': 'error',
      'for-direction': 'error',
      'getter-return': 'error',
      'no-async-promise-executor': 'error',
      'no-case-declarations': 'error',
      'no-class-assign': 'error',
      'no-compare-neg-zero': 'error',
      'no-cond-assign': 'error',
      'no-const-assign': 'error',
      'no-constant-binary-expression': 'error',
      'no-constant-condition': 'error',
      'no-control-regex': 'error',
      'no-debugger': 'error',
      'no-delete-var': 'error',
      'no-dupe-class-members': 'error',
      'no-dupe-else-if': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-empty': 'error',
      'no-empty-character-class': 'error',
      'no-empty-pattern': 'error',
      'no-empty-static-block': 'error',
      'no-ex-assign': 'error',
      'no-extra-boolean-cast': 'error',
      'no-fallthrough': 'error',
      'no-func-assign': 'error',
      'no-global-assign': 'error',
      'no-import-assign': 'error',
      'no-invalid-regexp': 'error',
      'no-irregular-whitespace': 'error',
      'no-loss-of-precision': 'error',
      'no-misleading-character-class': 'error',
      'no-new-native-nonconstructor': 'error',
      'no-nonoctal-decimal-escape': 'error',
      'no-obj-calls': 'error',
      'no-prototype-builtins': 'error',
      'no-redeclare': 'error',
      'no-regex-spaces': 'error',
      'no-self-assign': 'error',
      'no-setter-return': 'error',
      'no-shadow-restricted-names': 'error',
      'no-sparse-arrays': 'error',
      'no-this-before-super': 'error',
      'no-unassigned-vars': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-unsafe-negation': 'error',
      'no-unsafe-optional-chaining': 'error',
      'no-unused-labels': 'error',
      'no-unused-private-class-members': 'error',
      'no-unused-vars': 'error',
      'no-useless-backreference': 'error',
      'no-useless-catch': 'error',
      'no-useless-assignment': 'error',
      'no-useless-escape': 'error',
      'no-with': 'error',
      'preserve-caught-error': 'error',
      'require-yield': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
      'no-array-constructor': 'error',
      'no-unused-expressions': 'error',
      'no-useless-constructor': 'error',
      'no-empty-function': 'error',
      'typescript/await-thenable': 'error',
      'typescript/ban-ts-comment': ['error', { minimumDescriptionLength: 10 }],
      'typescript/no-array-delete': 'error',
      'typescript/no-base-to-string': 'error',
      'typescript/no-confusing-void-expression': 'error',
      'typescript/no-deprecated': 'error',
      'typescript/no-duplicate-enum-values': 'error',
      'typescript/no-duplicate-type-constituents': 'error',
      'typescript/no-dynamic-delete': 'error',
      'typescript/no-empty-object-type': 'error',
      'typescript/no-explicit-any': 'error',
      'typescript/no-extra-non-null-assertion': 'error',
      'typescript/no-extraneous-class': 'error',
      'typescript/no-floating-promises': 'error',
      'typescript/no-for-in-array': 'error',
      'typescript/no-generated-empty-object-type': 'error',
      'typescript/no-implied-eval': 'error',
      'typescript/no-invalid-void-type': 'error',
      'typescript/no-meaningless-void-operator': 'error',
      'typescript/no-misused-new': 'error',
      'typescript/no-misused-promises': 'error',
      'typescript/no-misused-spread': 'error',
      'typescript/no-mixed-enums': 'error',
      'typescript/no-namespace': 'error',
      'typescript/no-non-null-asserted-nullish-coalescing': 'error',
      'typescript/no-non-null-asserted-optional-chain': 'error',
      'typescript/no-non-null-assertion': 'error',
      'typescript/no-redundant-type-constituents': 'error',
      'typescript/no-require-imports': 'error',
      'typescript/no-this-alias': 'error',
      'typescript/no-unnecessary-boolean-literal-compare': 'error',
      'typescript/no-unnecessary-template-expression': 'error',
      'typescript/no-unnecessary-type-arguments': 'error',
      'typescript/no-unnecessary-type-assertion': 'error',
      'typescript/no-unnecessary-type-constraint': 'error',
      'typescript/no-unnecessary-type-conversion': 'error',
      'typescript/no-unnecessary-type-parameters': 'error',
      'typescript/no-unsafe-argument': 'error',
      'typescript/no-unsafe-assignment': 'error',
      'typescript/no-unsafe-call': 'error',
      'typescript/no-unsafe-declaration-merging': 'error',
      'typescript/no-unsafe-enum-assignment': 'error',
      'typescript/no-unsafe-enum-comparison': 'error',
      'typescript/no-unsafe-function-type': 'error',
      'typescript/no-unsafe-member-access': 'error',
      'typescript/no-unsafe-return': 'error',
      'typescript/no-unsafe-unary-minus': 'error',
      'typescript/no-useless-default-assignment': 'error',
      'typescript/no-wrapper-object-types': 'error',
      'typescript/only-throw-error': 'error',
      'typescript/prefer-as-const': 'error',
      'typescript/prefer-literal-enum-member': 'error',
      'typescript/prefer-namespace-keyword': 'error',
      'typescript/prefer-promise-reject-errors': 'error',
      'typescript/prefer-reduce-type-parameter': 'error',
      'typescript/prefer-return-this-type': 'error',
      'typescript/related-getter-setter-pairs': 'error',
      'typescript/require-await': 'error',
      'typescript/restrict-plus-operands': [
        'error',
        {
          allowAny: false,
          allowBoolean: false,
          allowNullish: false,
          allowNumberAndString: false,
          allowRegExp: false,
        },
      ],
      'typescript/restrict-template-expressions': [
        'error',
        {
          allowAny: false,
          allowBoolean: false,
          allowNever: false,
          allowNullish: false,
          allowNumber: false,
          allowRegExp: false,
        },
      ],
      'typescript/return-await': ['error', 'error-handling-correctness-only'],
      'typescript/triple-slash-reference': 'error',
      'typescript/unbound-method': 'error',
      'typescript/unified-signatures': 'error',
      'typescript/use-unknown-in-catch-callback-variable': 'error',
      'typescript/adjacent-overload-signatures': 'error',
      'typescript/array-type': 'error',
      'typescript/ban-tslint-comment': 'error',
      'typescript/class-literal-property-style': 'error',
      'typescript/consistent-generic-constructors': 'error',
      'typescript/consistent-indexed-object-style': 'error',
      'typescript/consistent-type-assertions': 'error',
      'typescript/consistent-type-definitions': 'error',
      'typescript/no-confusing-non-null-assertion': 'error',
      'typescript/no-inferrable-types': 'error',
      'typescript/non-nullable-type-assertion-style': 'error',
      'typescript/prefer-find': 'error',
      'typescript/prefer-for-of': 'error',
      'typescript/prefer-function-type': 'error',
      'typescript/prefer-includes': 'error',
      'typescript/prefer-nullish-coalescing': 'error',
      'typescript/prefer-regexp-exec': 'error',
      'typescript/prefer-string-starts-ends-with': 'error',
      'typescript/consistent-type-imports': 'error',
      'typescript/switch-exhaustiveness-check': 'error',
      'typescript/no-import-type-side-effects': 'error',
      'typescript/no-unnecessary-condition': 'error',
      'no-restricted-imports': ['error', { patterns: [WORKSPACE_PACKAGE_DEEP_IMPORT] }],
    },
    overrides: [
      {
        // Test code and the single-harness adapters (the daemon's sessions/AGENTS.md) name harnesses freely.
        files: ['**/*.{ts,tsx,js,mjs,cjs,mts,cts}'],
        excludeFiles: [...TEST_FILES, ...SINGLE_HARNESS_ADAPTERS],
        rules: {
          '10db/no-harness-branch': [
            'error',
            {
              fallbackAdvice: UI_ADVICE,
              // The first area whose path fragment a file's path holds applies.
              areas: [
                { under: 'apps/daemon/scripts/', advice: DAEMON_ADVICE, literals: false },
                { under: 'apps/daemon/src/', advice: DAEMON_ADVICE, literals: true },
                {
                  // The conversation kit and Sessions draw what an agent's capabilities say, never what its harness is.
                  under: 'apps/desktop/src/conversation/',
                  advice:
                    'The kit reads capabilities, never a harness (sessions UI spec section 11).',
                  literals: true,
                },
                {
                  under: 'apps/desktop/src/views/sessions/',
                  advice:
                    'The kit reads capabilities, never a harness (sessions UI spec section 11).',
                  literals: true,
                },
                {
                  // Account settings take an agent's words and sign-in style from `AccountDto.agent`.
                  under: 'apps/desktop/src/views/settings/accounts/',
                  advice: UI_ADVICE,
                  literals: true,
                  signinAdvice: "Read the account's `agent` from the daemon, not its kind.",
                },
                { under: 'apps/desktop/src/', advice: UI_ADVICE, literals: true },
              ],
            },
          ],
        },
      },
      {
        files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
        rules: {
          'constructor-super': 'off',
          'getter-return': 'off',
          'no-class-assign': 'off',
          'no-const-assign': 'off',
          'no-dupe-class-members': 'off',
          'no-dupe-keys': 'off',
          'no-func-assign': 'off',
          'no-import-assign': 'off',
          'no-new-native-nonconstructor': 'off',
          'no-obj-calls': 'off',
          'no-redeclare': 'off',
          'no-setter-return': 'off',
          'no-this-before-super': 'off',
          'no-unreachable': 'off',
          'no-unsafe-negation': 'off',
          'no-with': 'off',
          'no-var': 'error',
          'prefer-const': 'error',
          'prefer-rest-params': 'error',
          'prefer-spread': 'error',
        },
      },
      {
        // Plain JavaScript has no types for the type-aware rules to read.
        files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
        env: { node: true },
        rules: { ...JS_FILES_OFF, 'no-undef': 'error' },
      },
      {
        files: ['apps/desktop/src/**/*.{ts,tsx}'],
        plugins: ['react', 'jsx-a11y'],
        env: { browser: true },
        rules: {
          'react/rules-of-hooks': 'error',
          'react/exhaustive-deps': 'error',
          'react/static-components': 'error',
          'react/use-memo': 'error',
          'react/void-use-memo': 'error',
          'react/preserve-manual-memoization': 'error',
          'react/incompatible-library': 'error',
          'react/immutability': 'error',
          'react/globals': 'error',
          'react/refs': 'error',
          'react/set-state-in-effect': 'error',
          'react/error-boundaries': 'error',
          'react/purity': 'error',
          'react/set-state-in-render': 'error',
          'react/unsupported-syntax': 'error',
          'jsx-a11y/alt-text': 'error',
          'jsx-a11y/anchor-has-content': 'error',
          'jsx-a11y/anchor-is-valid': 'error',
          'jsx-a11y/aria-activedescendant-has-tabindex': 'error',
          'jsx-a11y/aria-props': 'error',
          'jsx-a11y/aria-proptypes': 'error',
          'jsx-a11y/aria-role': 'error',
          'jsx-a11y/aria-unsupported-elements': 'error',
          'jsx-a11y/autocomplete-valid': 'error',
          'jsx-a11y/click-events-have-key-events': 'error',
          'jsx-a11y/heading-has-content': 'error',
          'jsx-a11y/html-has-lang': 'error',
          'jsx-a11y/iframe-has-title': 'error',
          'jsx-a11y/img-redundant-alt': 'error',
          'jsx-a11y/interactive-supports-focus': [
            'error',
            {
              tabbable: [
                'button',
                'checkbox',
                'link',
                'progressbar',
                'searchbox',
                'slider',
                'spinbutton',
                'switch',
                'textbox',
              ],
            },
          ],
          'jsx-a11y/label-has-associated-control': 'error',
          'jsx-a11y/media-has-caption': 'error',
          'jsx-a11y/mouse-events-have-key-events': 'error',
          'jsx-a11y/no-access-key': 'error',
          'jsx-a11y/no-autofocus': 'error',
          'jsx-a11y/no-distracting-elements': 'error',
          'jsx-a11y/no-interactive-element-to-noninteractive-role': 'error',
          'jsx-a11y/no-noninteractive-element-interactions': [
            'error',
            {
              body: ['onError', 'onLoad'],
              iframe: ['onError', 'onLoad'],
              img: ['onError', 'onLoad'],
            },
          ],
          'jsx-a11y/no-noninteractive-element-to-interactive-role': 'error',
          'jsx-a11y/no-noninteractive-tabindex': 'error',
          'jsx-a11y/no-redundant-roles': 'error',
          'jsx-a11y/no-static-element-interactions': 'error',
          'jsx-a11y/role-has-required-aria-props': 'error',
          'jsx-a11y/role-supports-aria-props': 'error',
          'jsx-a11y/scope': 'error',
          'jsx-a11y/tabindex-no-positive': 'error',
          'no-restricted-imports': [
            'error',
            {
              patterns: [WORKSPACE_PACKAGE_DEEP_IMPORT],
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
        },
      },
      { files: ['apps/desktop/e2e/**/*.ts'], env: { node: true } },
      {
        // Every daemon module (src/<module>/) is reached through its index.ts only.
        files: ['apps/daemon/src/*/**/*.ts'],
        rules: {
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                WORKSPACE_PACKAGE_DEEP_IMPORT,
                {
                  // Tests may reach `../../test/fixtures`; only sibling modules are restricted.
                  regex: '^\\.\\./([^./][^/]*|\\.[^./][^/]*)/.+',
                  message: 'Import another daemon module through its index.ts only.',
                },
              ],
            },
          ],
        },
      },
      {
        files: ['apps/daemon/src/*.ts'],
        rules: {
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                WORKSPACE_PACKAGE_DEEP_IMPORT,
                {
                  regex: '^\\./[^/]+/.+',
                  message: 'Import a daemon module through its index.ts only.',
                },
              ],
            },
          ],
        },
      },
      {
        files: ['apps/daemon/src/**/*.ts'],
        rules: { '10db/narrow-db-reads': 'error' },
      },
      {
        files: ['apps/daemon/src/**/*.ts'],
        excludeFiles: ['**/*.test.ts'],
        rules: { '10db/no-sync-tree-removal': 'error' },
      },
      {
        // The daemon's outbound calls go through `outboundFetch`, which never offers HTTP/2
        // (apps/daemon/src/outbound/AGENTS.md). The fake sessions talk to the daemon's own loopback server.
        files: ['apps/daemon/src/**/*.ts'],
        excludeFiles: [
          '**/*.test.ts',
          'apps/daemon/src/outbound/**',
          'apps/daemon/src/sessions/fake-*.ts',
        ],
        rules: {
          '10db/no-global-fetch': 'error',
        },
      },
      {
        // The app's shared mutations: a saved answer or setting settles when the daemon accepts it, not when
        // the lists it changed are read again (apps/desktop/AGENTS.md). Other mutations may wait on their
        // refetch: a drawer, an opened session or a started copy relies on it.
        files: [
          'apps/desktop/src/daemon/queries.ts',
          'apps/desktop/src/daemon/people.ts',
          'apps/desktop/src/views/board/batch/use-start-work.ts',
        ],
        rules: { '10db/mutation-returns-nothing': 'error' },
      },
      {
        files: TEST_FILES,
        rules: { '10db/git-env-in-tests': 'error' },
      },
    ],
  },
  fmt: {
    printWidth: 100,
    singleQuote: true,
    sortPackageJson: false,
    // Generated files, files other tools write byte for byte, and checkouts and scratch that are not this
    // branch's code.
    ignorePatterns: [
      'pnpm-lock.yaml',
      '**/generated/',
      '**/*.toml',
      'apps/daemon/src/sessions/codex-generated/',
      // Written by `pnpm --filter @10db/daemon review:claude-tools`, as JSON.stringify lays it out.
      'apps/daemon/src/guard/reviewed-tools.listing.json',
      // Written by `node scripts/notices.mjs`.
      'THIRD-PARTY-NOTICES.txt',
      'packages/db/drizzle/',
      'apps/desktop/src-tauri/target/',
      'apps/desktop/dist-app/',
      'apps/desktop/src-tauri/gen/',
      'apps/desktop/src-tauri/resources/',
      'apps/desktop/src-tauri/binaries/',
      'docs/superpowers/',
      'scratch/',
      '.superpowers/',
      'spikes/',
      '.gate/',
      // Other checkouts of this repo, each formatted on its own branch.
      '.claude/worktrees/',
      'LICENSE',
      // Canonical texts, copied verbatim.
      'CODE_OF_CONDUCT.md',
      // release-please writes these in its own format: JSON.stringify layout and * bullets.
      'CHANGELOG.md',
      '.release-please-manifest.json',
      'apps/desktop/src-tauri/tauri.conf.json',
      // Append-only log: the formatter would re-pad the whole table on every new row.
      'docs/architecture/decisions.md',
      // Lanes and gates can't read .env* files, templates included.
      'apps/daemon/.env.example',
      // The plan-record acceptance documents are imported and exported byte for byte, a CRLF line included.
      'apps/daemon/test/fixtures/plan-bundle/*.md',
    ],
  },
});
