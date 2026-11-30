# A UI Workbench pass runs in its own copy

**Sizes.** Core: tasks 2, 3, 4, 5, 7, 8, 9 and 10 (worktrees, recovery, git landings, the sandbox, permissions, a
migration). Feature: tasks 6, 11, 12 and 14. Small: tasks 1 and 13. Fourteen cards in three tracks, about 3,500
lines changed before tests, more than half of them removals. One forward migration, generated last (task 13).

Spec: `docs/superpowers/specs/2026-11-29-10db-a-pass-runs-in-its-own-copy-design.md` (cited below as "spec §n").
Status: designed, not built. This pull request holds the spec, its decisions and this plan.

## Brief

**What changes for the builder.** A pass gets one copy of the repository and every page works there. Your folder
is never switched, held or dirtied, and Board work stops waiting for a pass. Starting a pass needs no setup: 10db
cuts the copy, installs it from the template, starts its app on a port it picks (from the preview command or the
dev script; for a stack like Ampsio's, a setup session works it out once and saves it to the project's settings),
and opens the workspace once the app answers. A failure is a sentence with what 10db tried and Try Again, never a
command. The pass header gains Open in Editor. Open PR, Commit and Merge look the same; the copy goes when the pass
closes or is discarded.

**What it buys.** The R2b failure (Your folder's stale install broke every page and every picture) can't happen;
Board work and a pass no longer share a folder.

**What could go wrong, and how we'd know.**

- _10db can't start a project's app in a copy._ Task 14 starts a pass on 10db, orgtools and Ampsio with nothing
  set up; this does not merge until all three open (or a gap is named, fixed or filed with the builder's word).
- _A pass's git work lands in Your folder or misses the copy._ Task 4's real-git test signs off from the copy
  and checks Your folder byte for byte; task 3's checks the open the same way.
- _A Commit Directly pass overwrites the builder's edits as it lands._ It lands through `promoteFastForward`,
  whose real-git tests already hold that; task 10 adds the pass's path through it.
- _A copy app reaches more than it should._ It gets only the project's switches; task 7's Seatbelt case checks a
  copy app can't bind with Allow localhost off and can't read an untracked `.env`. With the switch off the
  builder is asked in place (spec §7.1).
- _A local close gets stuck or lands over the builder's edits._ Its landing is one re-enterable step with its own
  state (spec §6.4); task 10's real-git tests land, wait on an edit in the way, and survive a moved base.
- _Disk and memory per pass._ Task 14 measures a copy (du, the app's resident memory, time to ready) on each
  project; the numbers go in the pull request.
- _A daemon restart strands a copy._ Task 3 kills the daemon mid-cut in its test; task 10 covers the retire.

**Calls the builder might disagree with,** each with its cost if wrong:

1. **Allow localhost is asked for in place** when a pass's app needs it and it is off (spec §7.1, the builder's
   ruling). Cost: a project with it off shows one extra click at its first pass.
2. **The inferred preview command is saved over one that names no port**, with an Activity line. Cost: a
   hand-written preview command is replaced by its port-taking form; the old value is in that line.
3. **Move to a Separate Copy for a lockfile or migration request goes** (spec §9). Cost: a page that changes
   the lockfile changes it for every page of its pass.
4. **The editor default is Launch Services' choice for source files** (spec §8). Cost: one setting.
5. **Open test passes are discarded in task 1,** their committed pages kept on their branches. Cost: none known.
6. **A pass starts from the base, not from Your folder's HEAD and edits** (spec Brief; confirmed by the
   builder). Cost: work the builder has only in Your folder is not in the pass.

**What is needed from the builder.** Nothing. Task 1 uses the authorisation already given.

## Global Constraints

- Root `AGENTS.md`, `.claude/rules/code-style.md` and `.claude/rules/testing.md` bind every card; read the
  `AGENTS.md` of every folder a card touches and update it in the same commit (docs are part of done).
- This is a coordinated build: one integration branch, `feat/pass-in-own-copy`, cut from `origin/main` after task
  1. Implementers work in `../10db-worktrees.noindex/<name>`, run the tests related to their change
  (`vitest related <files>`), typecheck and lint, then `make precheck` before a push; never `make check-changed`
  or the full gate. CI runs the suite.
- **No raw command in anything the builder reads** (10db Knowledge `product.no-raw-commands`): notices, cards,
  the start page and errors say what happened in a sentence; output tails go behind Show More, masked
  (`pictures/sign-in-output.ts`). A command string may appear only in Settings, where the builder set or reads it.
- **zod at every boundary:** a new route body, MCP input, settings value, `package.json` read at the start
  commit and child-process output parses through a schema in `packages/contracts`.
- **Every pass git call that reads or writes files, the index or HEAD names the copy** (`passCheckout`), never
  `project.repoPath`. Only the landing into Your folder (task 10) and worktree add/remove use the main checkout.
- **Nothing reads the copy's working tree to decide what to run.** Inference reads files at the start commit
  (`Git.bytesAt`), as the Workbench setup reads settings.
- **Migrations are forward-only and generated last.** 10db is past `v0.1.0`, so `packages/db/AGENTS.md`'s
  forward rule holds: never delete or regenerate a migration of `main`. Each card that changes
  `packages/db/src/schema.ts` (2, 5, 8 and 10) runs `pnpm --filter @10db/db generate` for a provisional migration
  on the integration branch, so tests and the drift check run. Task 13, after the final merge of `main`, deletes
  only this branch's provisional files (their SQL, journal entries and snapshots) and generates one migration.
  Every new column is nullable or has a default, so the migration applies to a database that holds the builder's
  pass rows. Only this pull request adds migrations while it is open.
- **Tests:** only those each card names; each proved red first; a commit adding one carries its `Value:` card.
  Tests that assert removed folder behaviour are deleted, not ported. No new test-only code: an injected
  dependency with a production default (the opener, the port picker) is fine.
- **Provider parity** holds as stated below; a card that runs a model says how each provider does it.
- A UI change is clicked through against the real daemon (the e2e or the dev window) before review, and its new
  states are shown to the builder as screenshots (`screens` skill) before work builds on them.
- Commits name their paths; subjects are Conventional Commits with scopes from `commitlint.config.js`.

## Provider parity

Every part but task 8 runs no model, so it behaves the same on a Claude plan, Claude through Bedrock or an API
key, and a ChatGPT/Codex plan. Task 8's copy setup is a lane of a 10db task on the project's account: Claude
Code for Claude accounts, Codex for a ChatGPT plan, with the same two MCP tools, its tries its own Bash calls under its own judge (a Codex lane is offered
10db's MCP tools as every lane is). Ampsio bills to a ChatGPT plan, so task 14's Ampsio dry run is the Codex
check. Pass lanes keep their built provider rules (`decisions/2026-11-11-a-pass-runs-on-the-projects-account-claude-or-codex.md`).

## Interfaces

New or changed signatures. Cards quote the ones they implement or call.

```ts
// packages/contracts/src/passes.ts
export const PassCopyState = {
  Making: 'making',
  /** Waits for the builder to turn on Allow localhost (spec §7.1). */
  NeedsLocalhost: 'needs_localhost',
  SettingUp: 'setting_up',
  Starting: 'starting',
  /** Saved work is being put back; a restart here only reruns the put-back. */
  PuttingBack: 'putting_back',
  Ready: 'ready',
  Failed: 'failed',
  Retiring: 'retiring',
  Gone: 'gone',
} as const;
export type PassCopyState = (typeof PassCopyState)[keyof typeof PassCopyState];

export const PassCopyStep = { Cut: 'cut', Install: 'install', Setup: 'setup', App: 'app' } as const;
export type PassCopyStep = (typeof PassCopyStep)[keyof typeof PassCopyStep];

export const PassCopyDto = z.object({
  state: z.enum(PassCopyState),
  /** The step that failed; null unless `state` is `failed`. */
  failedStep: z.enum(PassCopyStep).nullable(),
  /** One plain sentence; never a command. */
  problem: z.string().nullable(),
  /** What 10db tried, one plain line each. */
  tried: z.array(z.string()),
  /** The last lines of the failed step's output, masked; shown behind Show More. */
  tail: z.string().nullable(),
  /** The copy's folder while it stands. */
  folder: z.string().nullable(),
  /** Where the copy's app answers; null before `ready` or with no app. */
  appUrl: AppUrl.nullable(),
});
export type PassCopyDto = z.infer<typeof PassCopyDto>;
// PassDto gains `copy: PassCopyDto`; PassDto.returnBranch and startSha keep their names (spec §4.1).

// packages/contracts/src/chat.ts
export const EditorApp = {
  Default: 'default',
  Cursor: 'cursor',
  VsCode: 'vscode',
  Zed: 'zed',
  Windsurf: 'windsurf',
  Sublime: 'sublime',
  Nova: 'nova',
  BBEdit: 'bbedit',
  Finder: 'finder',
} as const;
export type EditorApp = (typeof EditorApp)[keyof typeof EditorApp];
export const EditorAppSchema = z.enum(EditorApp);
// SessionsSettingsDto gains `editorApp: EditorAppSchema.catch(EditorApp.Default)`;
// its patch gains `editorApp: EditorAppSchema.optional()`.

// packages/contracts/src/copy-setup.ts
export const SaveCopySetupInput = z.strictObject({
  appCommand: ProjectCommand,
  teardownCommand: ProjectCommand,
  devLoginCommand: ProjectCommand.optional(),
});
export type SaveCopySetupInput = z.infer<typeof SaveCopySetupInput>;
export const CannotSetUpCopyInput = z.strictObject({
  tried: z.array(z.string().min(1).max(300)).min(1).max(8),
  why: z.string().min(1).max(600),
});
export type CannotSetUpCopyInput = z.infer<typeof CannotSetUpCopyInput>;

// packages/db/src/store/passes.ts
export interface PassCopyPatch {
  readonly state?: PassCopyState;
  readonly failedStep?: PassCopyStep | null;
  readonly problem?: string | null;
  readonly tried?: readonly string[];
  readonly tail?: string | null;
  readonly appPort?: number | null;
  readonly appUrl?: AppUrl | null;
  readonly teardownCommand?: string | null;
  readonly teardownSha?: string | null;
}
export function patchPassCopy(w: WriteContext, passId: PassId, patch: PassCopyPatch): PassDto;
export function passOfBatch(db: DbReader, batchId: BatchId): PassDto | undefined;
export function passCopyFacts(db: DbReader, passId: PassId): PassCopyFacts;
export interface PassCopyFacts {
  /** Null for a pass opened before this build, which has no copy. */
  readonly copyId: CopyId | null;
  readonly appPort: number | null;
  readonly teardownCommand: string | null;
  readonly teardownSha: string | null;
  /** True once the copy has been `ready`; it never leaves `ready` while the pass is open after that. */
  readonly everReady: boolean;
}

// packages/contracts/src/passes.ts: a local close's landing (step 7), on the pass (spec §6.4)
export const PassLandStep = { Merging: 'merging', Gating: 'gating', Promoting: 'promoting' } as const;
export type PassLandStep = (typeof PassLandStep)[keyof typeof PassLandStep];
export const PassLandWait = {
  FolderOffBase: 'folder_off_base',
  EditsInTheWay: 'edits_in_the_way',
  IndexLocked: 'index_locked',
  BaseMoving: 'base_moving',
} as const;
export type PassLandWait = (typeof PassLandWait)[keyof typeof PassLandWait];
// packages/db/src/store/passes.ts
export interface PassLanding {
  readonly step: PassLandStep;
  readonly base: string;
  readonly candidate: string;
  readonly attempt: number;
  readonly wait: PassLandWait | null;
  readonly waitDetail: readonly string[];
  readonly retryAt: string | null;
}
export function getPassLanding(db: DbReader, passId: PassId): PassLanding | null;
export function setPassLanding(w: WriteContext, passId: PassId, landing: PassLanding | null): void;

// apps/daemon/src/delivery/copy-id.ts (changed): a pass's batch answers the pass's copy id.
export function copyIdForBatch(db: DbReader, batchId: BatchId | null): CopyId | null;

// apps/daemon/src/delivery/pass-copy.ts
export type PassCopyCut =
  | { readonly kind: 'cut'; readonly folder: string }
  | {
      readonly kind: 'failed';
      readonly step: typeof PassCopyStep.Cut | typeof PassCopyStep.Install;
      readonly problem: string;
      readonly tail: string;
    }
  | { readonly kind: 'stopped' };
/** The pass's batch's `checkoutOf`: the copy once the batch has a worktree. */
export function passCheckout(db: DbReader, pass: Pick<PassDto, 'batchId'>): string;
export function cutPassCopy(
  ctx: DeliveryContext,
  passId: PassId,
  signal: AbortSignal,
): Promise<PassCopyCut>;
/** Runs the pass's copy from its recorded state to `ready` or `failed`; safe to repeat. */
export function preparePassCopy(
  ctx: DeliveryContext,
  deps: PassCopyDeps,
  passId: PassId,
  signal: AbortSignal,
): Promise<void>;
export interface PassCopyDeps {
  readonly apps: PassApps;
  readonly setup: CopySetup;
}
// POST /passes/:passId/copy/retry -> 202 while OPEN and `failed`, else 409.

// apps/daemon/src/preview/free-port.ts (moved from review-preview/guest-preview.ts)
export function freePort(preferred: number | null): Promise<number>;

// apps/daemon/src/preview/serve-command.ts (pure)
export const PackageManager = { Pnpm: 'pnpm', Npm: 'npm', Yarn: 'yarn', Bun: 'bun' } as const;
export type PackageManager = (typeof PackageManager)[keyof typeof PackageManager];
export const Framework = {
  Vite: 'vite',
  Next: 'next',
  Astro: 'astro',
  Nuxt: 'nuxt',
  Webpack: 'webpack',
  ReactScripts: 'react-scripts',
  Other: 'other',
} as const;
export type Framework = (typeof Framework)[keyof typeof Framework];
export interface WebPackage {
  /** Relative to the repository root; '' for the root. */
  readonly dir: string;
  readonly scripts: Readonly<Record<string, string>>;
  readonly manager: PackageManager;
}
export interface ServeCommand {
  readonly command: string;
  readonly framework: Framework;
  /** True when the command passes `$PORT` itself; false when only the env var carries it. */
  readonly namesPort: boolean;
}
export function webPackageOf(
  packages: readonly WebPackage[],
  pageFiles: readonly string[],
): WebPackage | null;
export function inferServeCommand(pkg: WebPackage, previewCommand: string | null): ServeCommand | null;

// apps/daemon/src/sandbox/command-env.ts
/** Drops any inherited PORT and TENDB_APP_URL, then sets both for `app` when given. Applied last. */
export function withAppEnv(
  env: Readonly<Record<string, string>>,
  app: { readonly port: number } | null,
): Record<string, string>;
// GateRunInput (verify/gate-runner.ts) gains `readonly appPort?: number`; loopback stays the project's switch.
// PassCopyState also has NeedsLocalhost: 'needs_localhost' (spec §7.1); POST /passes/:passId/copy/retry answers
// 202 from `failed` or `needs_localhost`.

// apps/daemon/src/preview/pass-apps.ts
export type PassAppUp =
  | { readonly up: true; readonly appUrl: AppUrl | null }
  | {
      readonly up: false;
      /** The served app came up but its pages need a stack, or the repository shows one. */
      readonly stack: boolean;
      readonly problem: string;
      readonly tried: readonly string[];
      readonly tail: string;
    };
export interface PassApps {
  /** Starts the pass's app when it isn't running and waits until it is healthy or fails; `appUrl` null: no app. */
  ensure(passId: PassId, signal: AbortSignal): Promise<PassAppUp>;
  restart(passId: PassId): Promise<void>;
  stop(passId: PassId): Promise<void>;
  /** The pass's app address while it answers. */
  address(passId: PassId): AppUrl | null;
}
export interface PassAppsDeps {
  readonly gate: GateRunner;
  readonly state: StateStore;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly dataDir: string;
  readonly daemonPort: () => number;
  /** Signs the pictures browser in at a copy's site and loads `route`; built over `signIn`'s `PictureSite`. */
  readonly signedInLoad: (
    projectId: ProjectId,
    site: PictureSite,
    route: string,
    signal: AbortSignal,
  ) => Promise<'stays' | 'lands_on_sign_in' | 'unchecked'>;
}
export function createPassApps(deps: PassAppsDeps): PassApps;

// apps/daemon/src/pictures/storage-state.ts (new beside forgetStorageState)
/** Drops one copy's storage state, `browser/<project>/copy-<copy id>.json`; the project's own stays. */
export function forgetCopyStorageState(dataDir: string, projectId: ProjectId, copyId: CopyId): void;

// apps/daemon/src/sessions/claude-tool-calls.ts (changed): a Bash call's exitCode is 0 when its tool result is
// not an error, the number its result's "Exit code <n>" line names when it is, and null when neither says.

// apps/daemon/src/copy-setup/copy-setup.ts
export interface CopySetupStart {
  readonly failure: { readonly problem: string; readonly tail: string } | null;
}
export type CopySetupOutcome =
  | { readonly kind: 'saved' }
  | { readonly kind: 'cannot'; readonly problem: string; readonly tried: readonly string[] }
  | { readonly kind: 'stopped' };
export interface CopySetup {
  run(passId: PassId, start: CopySetupStart, signal: AbortSignal): Promise<CopySetupOutcome>;
}
// MCP tools offered only to the setup task's lane: save_copy_setup (SaveCopySetupInput),
// cannot_set_up_copy (CannotSetUpCopyInput). Tries are the lane's own Bash calls (spec §5.3).

// apps/daemon/src/pictures/copy-task.ts (changed)
export interface TaskCopy {
  readonly copyId: CopyId;
  readonly folder: string;
  /** A pass copy's running app; null for a local copy, whose app the copy app command starts. */
  readonly appUrl: AppUrl | null;
}
export function copyOfTask(db: TendbDatabase, taskId: TaskId): TaskCopy | null;

// apps/daemon/src/screens/dev-ui-origins.ts
/** The configured dev UI origin and the app origin of each live pass copy of the project whose app address has it. */
export function devUiOrigins(db: DbReader, configured: string | null): ReadonlySet<string>;

// apps/daemon/src/pass/open-in-editor.ts
export type FolderOpener = (app: string, folder: string, signal: AbortSignal) => Promise<void>;
export function createFolderOpener(run?: RunOpen): FolderOpener;
export interface EditorLookup {
  /** The bundle id Launch Services opens `public.source-code` with; null when it can't say. */
  defaultForSourceCode(): Promise<string | null>;
  installed(bundleId: string): Promise<boolean>;
}
/** The app name `open -a` takes for the setting. */
export function chooseEditor(setting: EditorApp, lookup: EditorLookup): Promise<string>;
// POST /passes/:passId/open-in-editor -> 204; 409 while the copy is not standing; 502 with words when open fails.
```

## State table

Spec §11 rows A-U are the design each card handles (the spec holds the one copy of the table); cards name
their rows. Summary:

| Rows | Who handles them |
|---|---|
| A, B, H, K, T, U (cut, install, Try Again, Discard, a message or Close before ready) | task 3 |
| C, G, I, H2-H4 (app up, app fails, app exits after ready, the Allow localhost ask) | task 7 (daemon), task 12 (the start page) |
| D, E, F, J (stack setup) | task 8 |
| L, M, N, O, P, Q, R, S (close, discard, settle, retire) | task 10 |

## Tracks

- **A, the copy's life:** 2 → 4 → 3 → 5 → 10, one after another, each merge green. Task 4 first, as a refactor
  that changes nothing while the batch has no worktree (`passCheckout` is the batch's `checkoutOf`); task 3 then
  moves the open into the copy and deletes the tests it invalidates; task 5 removes what is left. Task 10 also
  needs 7 (`PassApps.stop`, the per-copy forget).
- **B, the app:** 6 (needs 2) → 7 (needs 3, 6) → 8 and 9 (need 7), side by side.
- **C, what the builder sees:** 11 (needs 2) → 12 (needs 3, 7, 11).
- Task 1 runs before the integration branch is cut. Task 13 runs once 2-12 have merged into it; task 14 last.

## Tasks

| # | Task | Size | Track |
|---|---|---|---|
| 1 | Close or discard the builder's open test passes | Small | first |
| 2 | Contracts and schema for a pass's copy, the editor setting and the setup tools | Core | A |
| 4 | Every pass git call, the page launch, the watcher and the folder card follow the pass's checkout | Core | A |
| 3 | Open cuts the pass's copy; recovery, the launch hold and Try Again | Core | A |
| 5 | Remove W9, the dirt and opening's folder checks | Core | A |
| 6 | Infer the copy's served command from the web package's dev script | Feature | B |
| 7 | The copy's app: one per pass, on a port 10db picks, healthy before the pass opens | Core | B |
| 8 | The copy setup session for stack projects | Core | B |
| 9 | Pictures, sign-in, the Preview window and the dev UI token at the copy's address | Core | B |
| 10 | Close and Discard retire the copy; a pass with nowhere to merge lands by fast-forward | Core | A |
| 11 | Open in Editor: the route, the editor choice, the setting | Feature | C |
| 12 | The Workbench: progress card, failure and Try Again, Open in Editor, the folder lines gone; e2e | Feature | C |
| 13 | Docs sweep and the migration, generated after the final merge of `main` | Small | last |
| 14 | Dry run: 10db, orgtools and Ampsio each start a pass with nothing set up | Feature | last |

Cards: `docs/superpowers/plans/2026-11-29-pass-runs-in-its-own-copy/task-<n>.md`.

## Facts the cards rely on

- A worktree shares refs and objects with the main checkout; HEAD, the index and files are its own. So kept
  refs (`refs/10db/passes/...`), the shared chain and review refs written from the copy are seen from the main
  checkout, and the pass branch, checked out in the copy, can't be checked out in Your folder.
- `checkoutOf`, `claimScopeOf` and `allCheckouts` (`apps/daemon/src/delivery/checkout.ts:20-80`) already
  treat a batch with a worktree as its own checkout, for lanes, claims and every sandbox's deny list.
- The scheduler and the ship trigger skip a batch with a `pass_id`. Start-up's batch recovery skips one only in
  its steps 2 and 3 (`apps/daemon/src/delivery/recover.ts:228`, `:239`); its step 1 walks every CUTTING batch
  (`:187-220`), since a pass batch was never CUTTING. Task 3 adds the skip, so a pass's CUTTING batch is the
  pass's own recovery's to cut (`resumePassWork`).
- A page launches through `scheduler/pass-launch.ts`, whose `folderOn` today is "Your folder's HEAD names the pass
  branch" (`scheduler/scheduler.ts:243-274`); `runner/runner.ts` reads it too. Task 4 makes it read the pass's
  checkout; task 3 adds "the copy is `ready`" to the launch facts.
- The Claude adapter records a Bash call's `exitCode` as null (`apps/daemon/src/sessions/claude-tool-calls.ts:253-264`);
  the Codex adapter fills it (`codex-tool-calls.ts:212-247`). Task 8 fills Claude's.
- Researched on 2026-11-29 (read-only): 10db's UI is Vite with a pinned port (`apps/desktop/vite.config.ts:48`);
  orgtools' and Ampsio's are Next 16 under `orgtools/frontend` and `amps/frontend`, each with its own
  `pnpm-lock.yaml`; orgtools' API is reached only through its nginx on port 80 and its compose pins host ports,
  `container_name: mailpit` and named volumes; Ampsio's Makefile has copy-aware targets keyed on `TENDB_COPY_ID`
  (`make migrate`, `make copy-teardown`, `make t`), refuses `make up` in a copy, and has a per-copy compose overlay
  for its e2e (`amps/frontend/e2e/compose.copy.yml`).
