import { z } from 'zod';
import { AcceptanceDetail } from './acceptance';
import { GateCheckDetail } from './gate-check';
import { LandingDetail } from './landing-record';
import { StoredWatchpointDetail } from './watchpoint-hit';
import { StoredEvalCoverageDetail } from './eval-coverage';
import { ProjectHarnesses } from './harnesses';
import { USAGE_HANDOFF_AT, USAGE_HANDOFF_MAX, USAGE_HANDOFF_MIN } from './accounts';
import { AllowedCommands } from './allowed-commands';
import { PROJECT_COMMAND_MAX_CHARS } from './project-command-length';
import { AppUrl } from './app-url';
import { ProjectRepoFileDto } from './project-file';
import { AuthoringPrompt, HoldCause } from './assumptions';
import { CriterionMark } from './criterion-marks';
import { processOnlyProblem, refuseProcessOnly } from './criterion-class';
import { AUTO_CEILING_DEFAULTS, AUTO_START_PER_DAY_DEFAULT } from './auto-ceiling';
import { ModelSetting } from './catalogue';
import { BranchName, PrTitlePrefix } from './git-names';
import { ClaudeHarnessSettingsText, CodexHarnessSettings } from './harness-settings';
import { ExternalLink } from './external';
import { GuestAdapter } from './review';
import { ProjectIcon } from './project-icon';
import { HyphenatedKey } from './keys';
import { AreaRole, AreaRoute, PageLabel, areaRolesProblem } from './page-areas';
import { EffectiveRigorSource, Rigor, RigorSource, TaskKind } from './rigor';
import { ScreensMatrix } from './task-screens';
import {
  AccountId,
  BatchId,
  BoardColumnId,
  EvidenceId,
  GoalId,
  HandoffId,
  InboxItemId,
  LandingGroupId,
  PassId,
  PersonId,
  PermissionRuleId,
  ProjectId,
  SessionId,
  TaskId,
  TaskMessageId,
  TaskScreenId,
  WorkstreamId,
} from './ids';
import {
  BoardStatus,
  Delivery,
  Effort,
  EvidenceKind,
  InboxKind,
  InboxState,
  KnowledgeScope,
  LandingProtection,
  Provider,
  QuestionCategory,
  RoutedBy,
  TaskStatus,
  Urgency,
  WorkspaceMode,
  WorkstreamState,
} from './states';
import { DEFAULT_PROJECT_LANDING, ProjectLanding, TaskLanding } from './landing';
import { QueueWait } from './queue-wait';
import { StakeholderSendDto } from './slack';
import { WorkstreamStep } from './steps';

const Name = z.string().regex(/^[a-z][a-z0-9-]*$/, 'lowercase letters, digits and hyphens');

/** An area's name, as a project's area vocabulary spells it. */
export const AreaName = Name;
const Timestamp = z.iso.datetime();

const CONTROL_CHARACTER = /\p{Cc}/u;
/**
 * A task or batch title: one line, since in pull-request delivery it becomes the pull request's
 * title, and GitHub refuses one with a newline only after the branch is pushed.
 */
export const TITLE_MAX = 200;
export const Title = z
  .string()
  .min(1)
  .max(TITLE_MAX)
  .refine((t) => !CONTROL_CHARACTER.test(t), 'no control characters such as newlines or tabs');

/** The longest task why: one sentence. */
export const WHY_MAX = 200;

/** Why a task matters, in one sentence; empty means none. */
export const Why = z
  .string()
  .max(WHY_MAX, `The why is at most ${String(WHY_MAX)} characters`)
  .refine(
    (t) => !CONTROL_CHARACTER.test(t),
    'The why is one line, with no control characters such as newlines or tabs',
  );

const GlobbedDef = z.object({ name: Name, globs: z.array(z.string().min(1)).min(1) });

/**
 * An area: the files its globs match. `catchAll` makes it the project's fallback, as CODEOWNERS
 * falls back to its widest rule: a path no other area matches falls in it, so a file added later
 * (a new package, a first dotfile) is in an area. A path another area matches is never in it. A
 * project has at most one (`atMostOneCatchAll`); absent or false is an ordinary area.
 *
 * `role` says whether the area is a page of the project's app or code pages share; absent, the area
 * behaves as it always has. `route` is the path that shows a page, and `label` the name the builder reads it by (`pageLabel`), on a page only. Two pages may not
 * share a file (`areaRolesProblem`, checked on create and on patch).
 */
export const AreaDef = GlobbedDef.extend({
  catchAll: z.boolean().optional(),
  role: z.enum(AreaRole).optional(),
  route: AreaRoute.optional(),
  label: PageLabel.optional(),
});
export type AreaDef = z.infer<typeof AreaDef>;

/** The refusal for a project with two catch-all areas. */
export const ONE_CATCH_ALL = 'Only one area can be the catch-all';

/** Whether at most one of `areas` is the catch-all. */
export function atMostOneCatchAll(
  areas: readonly Pick<AreaDef, 'catchAll'>[] | undefined,
): boolean {
  return (areas ?? []).filter((a) => a.catchAll === true).length <= 1;
}

/** Adds the areas' role and route problem, if any, to a project being parsed. */
function checkAreaRoles(areas: readonly AreaDef[] | undefined, ctx: z.RefinementCtx): void {
  const problem = areaRolesProblem(areas ?? []);
  if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path: ['areas'] });
}

/**
 * What a hazard is exclusive across. `copy`: one checkout, so tasks in separate worktrees hold it at
 * the same time and tasks sharing a checkout (shared mode, or one batch) queue. `project`: every task
 * of the project, whatever its checkout, because the hazard names something the copies share.
 */
export const HazardScope = { Copy: 'copy', Project: 'project' } as const;
export type HazardScope = (typeof HazardScope)[keyof typeof HazardScope];

/**
 * A hazard is an exclusive claim. `commands` are command prefixes that need it, as words: the guard
 * drops flags (and the value of flags like `--filter`) before comparing, so `pnpm -w add x` and
 * `pnpm --filter y add x` both match `pnpm add`. `scope` is absent in a project stored before
 * hazards had one; `hazardScope` reads it.
 */
export const HazardDef = GlobbedDef.extend({
  commands: z.array(z.string().min(1)),
  scope: z.enum([HazardScope.Copy, HazardScope.Project]).optional(),
});
export type HazardDef = z.infer<typeof HazardDef>;

/** The scope of the stock hazards, which a stored hazard of the same name with no scope takes. */
const DEFAULT_HAZARD_SCOPES: Readonly<Record<string, HazardScope>> = {
  migrations: HazardScope.Project,
  deps: HazardScope.Copy,
  harness: HazardScope.Copy,
};

/** A hazard's scope: its own, else its stock namesake's, else the whole project. */
export function hazardScope(hazard: Pick<HazardDef, 'name' | 'scope'>): HazardScope {
  return hazard.scope ?? DEFAULT_HAZARD_SCOPES[hazard.name] ?? HazardScope.Project;
}

/** Brackets and braces in a path pattern must close, in order. */
function bracketsClose(glob: string): boolean {
  const open: string[] = [];
  for (const ch of glob) {
    if (ch === '[') open.push(']');
    else if (ch === '{') open.push('}');
    else if ((ch === ']' || ch === '}') && open.pop() !== ch) return false;
  }
  return open.length === 0;
}

/**
 * A path pattern the builder writes in Settings: relative to the project folder, `/` between
 * folders, no `..`, and brackets and braces that close.
 */
export const PathPattern = z
  .string()
  .min(1)
  .refine(
    (g) => !g.startsWith('/') && !/^[A-Za-z]:/.test(g),
    'must be relative to the project folder',
  )
  .refine((g) => !g.includes('\\'), 'use / between folders, not a backslash')
  .refine((g) => !g.split('/').includes('..'), 'must not go up a folder with ..')
  .refine(bracketsClose, 'has a [ or { that is never closed');

/** The stock hazard over dependency manifests, lockfiles and the commands that change them. */
export const DEPS_HAZARD = 'deps';

export const DEFAULT_HAZARDS: readonly HazardDef[] = [
  {
    name: 'migrations',
    globs: [
      '**/migrations/**',
      '**/drizzle/**',
      '**/alembic/versions/**',
      '**/db/migrate/**',
      '**/prisma/migrations/**',
    ],
    commands: [
      'drizzle-kit generate',
      'pnpm db:migrate',
      'npm db:migrate',
      'yarn db:migrate',
      // Django. `manage.py` is the script `./manage.py` and `python manage.py` run.
      'manage.py makemigrations',
      'manage.py migrate',
      'manage.py squashmigrations',
      'python manage.py makemigrations',
      'python manage.py migrate',
      'python manage.py squashmigrations',
      'python3 manage.py makemigrations',
      'python3 manage.py migrate',
      'python3 manage.py squashmigrations',
      'django-admin makemigrations',
      'django-admin migrate',
      // Alembic.
      'alembic revision',
      'alembic upgrade',
      'alembic downgrade',
      // Rails.
      'rails generate migration',
      'rails g migration',
      'rails db:migrate',
      'rails db:rollback',
      'rake db:migrate',
      'rake db:rollback',
      // Prisma.
      'prisma migrate dev',
      'prisma migrate deploy',
      'prisma migrate reset',
      'prisma db push',
    ],
    // The migrations run against a database every copy shares.
    scope: HazardScope.Project,
  },
  {
    name: DEPS_HAZARD,
    globs: [
      '**/package.json',
      '**/package-lock.json',
      '**/npm-shrinkwrap.json',
      'pnpm-lock.yaml',
      '**/pnpm-lock.yaml',
      '**/yarn.lock',
      '**/bun.lock',
      '**/bun.lockb',
      '**/Cargo.toml',
      '**/Cargo.lock',
      '**/pyproject.toml',
      '**/uv.lock',
      '**/poetry.lock',
      '**/requirements*.txt',
      '**/requirements/*.txt',
      '**/Pipfile',
      '**/Pipfile.lock',
      '**/go.mod',
      '**/go.sum',
      '**/Gemfile',
      '**/Gemfile.lock',
    ],
    commands: [
      'pnpm add',
      'pnpm remove',
      'pnpm rm',
      'pnpm install',
      'pnpm i',
      'pnpm it',
      'pnpm ci',
      'pnpm install-test',
      'pnpm clean-install',
      'bun add',
      'bun remove',
      'bun install',
      'bun i',
      'bun update',
      'pnpm update',
      'pnpm up',
      'pnpm uninstall',
      'pnpm un',
      'pnpm upgrade',
      'npm install',
      'npm i',
      'npm add',
      // Installs from the lockfile and changes no manifest, but it deletes node_modules first, which
      // every lane in a shared checkout reads.
      'npm ci',
      'npm uninstall',
      'npm install-test',
      'npm update',
      'npm un',
      'yarn add',
      'yarn remove',
      'yarn install',
      'yarn up',
      'yarn upgrade',
      'cargo add',
      'cargo remove',
      'cargo update',
      // uv.
      'uv add',
      'uv remove',
      'uv lock',
      'uv sync',
      'uv pip install',
      'uv pip uninstall',
      'uv pip sync',
      'uv pip compile',
      // Poetry.
      'poetry add',
      'poetry remove',
      'poetry lock',
      'poetry install',
      'poetry update',
      'poetry sync',
      // pip, Pipenv and pip-tools.
      'pip install',
      'pip uninstall',
      'pip3 install',
      'pip3 uninstall',
      'pipenv install',
      'pipenv uninstall',
      'pipenv update',
      'pipenv lock',
      'pip-compile',
      'pip-sync',
      // Go modules.
      'go get',
      'go mod tidy',
      'go mod download',
      'go mod vendor',
      'go mod edit',
      // Bundler.
      'bundle add',
      'bundle remove',
      'bundle install',
      'bundle update',
      'bundle lock',
    ],
    // Each copy has its own manifests, lockfile and node_modules; a clash is settled at merge.
    scope: HazardScope.Copy,
  },
  {
    name: 'harness',
    globs: ['AGENTS.md', '**/AGENTS.md', '.claude/**', '.codex/**'],
    commands: [],
    // Files each copy has its own version of.
    scope: HazardScope.Copy,
  },
];

/**
 * The commands each release added to the stock hazards after the first, oldest first, keyed by
 * hazard name. A project keeps the hazard list it was added with, so 10db adds each revision it has
 * not yet applied to the stored hazard of that name once (`addStockHazardCommands` in @10db/db);
 * a command the builder removes after that stays removed. A command added to `DEFAULT_HAZARDS`
 * goes in a new revision at the end, never in an old one.
 */
export interface StockHazardRevision {
  /** The commands the release added, keyed by hazard name. */
  readonly commands?: Readonly<Record<string, readonly string[]>>;
  /** The globs the release added, keyed by hazard name. */
  readonly globs?: Readonly<Record<string, readonly string[]>>;
}

export const STOCK_HAZARD_REVISIONS: readonly StockHazardRevision[] = [
  // #108, 2026-10-28.
  {
    commands: {
      deps: [
        'pnpm uninstall',
        'pnpm un',
        'pnpm upgrade',
        'npm add',
        'npm ci',
        'npm un',
        'yarn add',
        'cargo update',
      ],
    },
  },
  // #202, 2026-10-31.
  {
    commands: {
      migrations: ['npm db:migrate', 'yarn db:migrate'],
      deps: [
        'pnpm it',
        'pnpm ci',
        'pnpm install-test',
        'pnpm clean-install',
        'bun add',
        'bun remove',
        'bun install',
        'bun i',
        'bun update',
        'npm install-test',
        'npm update',
        'yarn remove',
        'yarn install',
        'yarn up',
        'yarn upgrade',
      ],
    },
  },
  // Lockfiles and migrations of the Python, Go and Ruby stacks, at any depth, 2026-11-08.
  {
    globs: {
      migrations: ['**/alembic/versions/**', '**/db/migrate/**', '**/prisma/migrations/**'],
      deps: [
        '**/package-lock.json',
        '**/npm-shrinkwrap.json',
        '**/pnpm-lock.yaml',
        '**/yarn.lock',
        '**/bun.lock',
        '**/bun.lockb',
        '**/pyproject.toml',
        '**/uv.lock',
        '**/poetry.lock',
        '**/requirements*.txt',
        '**/requirements/*.txt',
        '**/Pipfile',
        '**/Pipfile.lock',
        '**/go.mod',
        '**/go.sum',
        '**/Gemfile',
        '**/Gemfile.lock',
      ],
    },
    commands: {
      migrations: [
        'manage.py makemigrations',
        'manage.py migrate',
        'manage.py squashmigrations',
        'python manage.py makemigrations',
        'python manage.py migrate',
        'python manage.py squashmigrations',
        'python3 manage.py makemigrations',
        'python3 manage.py migrate',
        'python3 manage.py squashmigrations',
        'django-admin makemigrations',
        'django-admin migrate',
        'alembic revision',
        'alembic upgrade',
        'alembic downgrade',
        'rails generate migration',
        'rails g migration',
        'rails db:migrate',
        'rails db:rollback',
        'rake db:migrate',
        'rake db:rollback',
        'prisma migrate dev',
        'prisma migrate deploy',
        'prisma migrate reset',
        'prisma db push',
      ],
      deps: [
        'uv add',
        'uv remove',
        'uv lock',
        'uv sync',
        'uv pip install',
        'uv pip uninstall',
        'uv pip sync',
        'uv pip compile',
        'poetry add',
        'poetry remove',
        'poetry lock',
        'poetry install',
        'poetry update',
        'poetry sync',
        'pip install',
        'pip uninstall',
        'pip3 install',
        'pip3 uninstall',
        'pipenv install',
        'pipenv uninstall',
        'pipenv update',
        'pipenv lock',
        'pip-compile',
        'pip-sync',
        'go get',
        'go mod tidy',
        'go mod download',
        'go mod vendor',
        'go mod edit',
        'bundle add',
        'bundle remove',
        'bundle install',
        'bundle update',
        'bundle lock',
      ],
    },
  },
];

/** One directory name copied into a worktree: no `/`, not `.`, `..` or `.git`, no NUL, 1-255 chars. */
export const WorktreeSeedName = z
  .string()
  .min(1)
  .max(255)
  .refine((n) => !n.includes('/') && !n.includes('\0') && !['.', '..', '.git'].includes(n), {
    error: 'Name one directory: no slash, ".", ".." or ".git"',
  });
export type WorktreeSeedName = z.infer<typeof WorktreeSeedName>;

/** The ignored directories a worktree borrows from the main checkout unless a project says otherwise. */
export const DEFAULT_WORKTREE_SEED = ['node_modules'] as const;

const WorktreeSeed = z.array(WorktreeSeedName).max(32);

/** Characters that would make a generated path a pattern or an escape: paths are literal. */
const GENERATED_PATH_FORBIDDEN = /[\\*?[\]{}!]|\0/;

/**
 * A file or folder of the repository that a command makes and a base merge takes from the base's
 * side: a POSIX path relative to the repository root. A trailing `/` names a folder and everything
 * under it. No glob characters, no `..` or `.git` component.
 */
export const GeneratedPath = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (p) =>
      !p.startsWith('/') &&
      !GENERATED_PATH_FORBIDDEN.test(p) &&
      !p.split('/').some((part, i, parts) => {
        const last = i === parts.length - 1;
        return (
          (part === '' && !(last && p.endsWith('/') && parts.length > 1)) ||
          ['.', '..', '.git'].includes(part)
        );
      }),
    {
      error:
        'Name a file or a folder ending in /, relative to the repository: no leading /, "..", ".git", empty parts or pattern characters',
    },
  );
export type GeneratedPath = z.infer<typeof GeneratedPath>;

/** The refusal for generated paths with no command to rebuild them. */
export const GENERATED_PATHS_NEED_COMMAND =
  'Generated paths need a regenerate command: set the command that rebuilds them';

/** The refusal for a regenerate command with no generated paths to rebuild. */
export const REGENERATE_NEEDS_PATHS =
  'A regenerate command needs generated paths: list the files or folders it makes';

const GeneratedPaths = z.array(GeneratedPath).max(32);

/**
 * The area and hazard names whose tasks are proposed a separate copy unless a project says
 * otherwise: the stock hazards every project has. A project adds its own, such as `contracts`.
 */
export const DEFAULT_ISOLATE = ['migrations', DEPS_HAZARD] as const;

/** Area and hazard names, not globs; a name the project doesn't define yet matches no task. */
const Isolate = z.array(Name).max(64);

const UsageHandoffAt = z.number().min(USAGE_HANDOFF_MIN).max(USAGE_HANDOFF_MAX);

/** The refusal for a default landing in a branch that is not named. */
export const NAME_LANDING_BRANCH = 'Name the branch new tasks land in';

/**
 * The refusal for a pre-check on a project with no gate command, and for clearing the gate command
 * while a pre-check is set: a project without a gate command runs nothing.
 */
export const PRECHECK_NEEDS_GATE = 'A pre-check needs a gate command: set a gate command first';

export { PROJECT_COMMAND_MAX_CHARS } from './app-commands';
export { AppUrl, isLoopbackOrigin } from './app-url';

/** What a project that delivers locally must have before its tasks default to separate copies. */
export const LOCAL_COPY_DEFAULT_NEEDS =
  'Separate copies as the default need copies turned on and a gate command: set both first';

/**
 * A new project's placement with what it left out filled in: separate copies wherever it can run
 * them, which is pull request delivery, or local delivery with a gate command, since a local copy
 * lands only after the gate runs. A project that can't run them works in its one checkout.
 */
function resolvedPlacement(p: {
  readonly delivery: Delivery;
  readonly gateCommand: string | null;
  readonly workspaceMode?: WorkspaceMode | undefined;
  readonly localCopies?: boolean | undefined;
}): { workspaceMode: WorkspaceMode; localCopies: boolean } {
  const localCopies =
    p.localCopies ??
    (p.delivery === Delivery.Local &&
      p.gateCommand !== null &&
      p.workspaceMode !== WorkspaceMode.Shared);
  const canCopy = p.delivery === Delivery.PullRequest || (localCopies && p.gateCommand !== null);
  return {
    workspaceMode: p.workspaceMode ?? (canCopy ? WorkspaceMode.Worktree : WorkspaceMode.Shared),
    localCopies,
  };
}

const HARNESS_NEEDS_ACCOUNT = 'A harness is chosen for an account: send the account with it';
const FALLBACK_HARNESS_NEEDS_ACCOUNT =
  'A backup harness is chosen for a backup account: send the account with it';

export const ProjectInput = z
  .object({
    name: z.string().min(1),
    repoPath: z.string().startsWith('/'),
    /** The command that checks a task's work; null means the builder checks each finished task. */
    gateCommand: z.string().min(1).nullable().default(null),
    /**
     * The command that checks only what a task's diff touched. 10db runs it after each implement
     * step instead of the gate command; the ship gate still runs the gate command. Null keeps the
     * gate command for both.
     */
    changedCheckCommand: z.string().min(1).nullable().default(null),
    /**
     * The command that runs on the Mac in place of the gate when the pull request's base branch has
     * required checks on GitHub (CI-decides spec §3). Null keeps running the gate. Refused without
     * a gate command.
     */
    precheckCommand: z.string().min(1).nullable().default(null),
    /**
     * Files and folders (ending in `/`) a command makes. A base merge takes their conflicts from the
     * base's side and rebuilds them with `regenerateCommand` once the merge step has resolved the rest.
     */
    generatedPaths: GeneratedPaths.default(() => []),
    /** Rebuilds `generatedPaths` under the gate's sandbox; set together with them. */
    regenerateCommand: z.string().min(1).max(PROJECT_COMMAND_MAX_CHARS).nullable().default(null),
    areas: z.array(AreaDef).min(1),
    hazards: z.array(HazardDef).default(() => [...DEFAULT_HAZARDS]),
    maxLanes: z.int().min(1).max(16).default(2),
    // Defaults hand off at about 300k tokens on a 1M window, at the next step boundary, and tell the agent firmly
    // to hand off at about 400k: accuracy and recall degrade gradually as context grows, with no safe threshold,
    // and 400k is the builder's hard point (decisions/2026-11-25-lanes-hand-off-at-300k-and-stop-at-400k.md).
    // While a project keeps both defaults, a lane on a 1M window runs a token band instead
    // (decisions/2026-11-30-lanes-on-a-1m-window-hand-off-at-a-checkpoint.md).
    // Low minimums let acceptance runs force a handoff on a large context window.
    handoffPct: z.int().min(5).max(95).default(30),
    nudgePct: z.int().min(6).max(98).default(40),
    humanWaitMinutes: z.int().min(1).max(240).default(10),
    /** The rigor a task gets when nothing else sets one. */
    defaultRigor: z.enum(Rigor).default(Rigor.Standard),
    /** The most a task may cost, in USD, compared with a profile's AA cost per task; null for no ceiling. */
    budgetCeiling: z.number().positive().nullable().default(null),
    /**
     * A vitest test file is set aside in 10db's own checks once its open flaky-test task counts this many
     * flakes; null never sets one aside.
     */
    flakeQuarantineAfter: z.int().min(2).max(20).nullable().default(null),
    /** Dollars of 10db's own work a day on a metered account before its new sessions wait. */
    autoCeilingUsd: z.number().positive().default(AUTO_CEILING_DEFAULTS.usd),
    /** The share of a plan's limit (0 to 1) 10db's own work may use in a day before its new sessions wait. */
    autoCeilingShare: z.number().positive().max(1).default(AUTO_CEILING_DEFAULTS.share),
    /** Sessions of 10db's own work a day that could not be measured before its new sessions wait. */
    autoCeilingSessions: z.int().min(1).default(AUTO_CEILING_DEFAULTS.sessions),
    /** A free lane starts the top Ready task on its own. */
    autoStart: z.boolean().default(false),
    /** The most tasks Auto-start starts in a day. */
    autoStartPerDay: z.int().min(1).default(AUTO_START_PER_DAY_DEFAULT),
    /** A run's question the builder already answered is answered with that answer, with no card to wait on. */
    answerFromRecords: z.boolean().default(false),
    /** How finished work leaves the machine: on the checked-out branch, or as a batch's pull request. */
    delivery: z.enum(Delivery).default(Delivery.Local),
    /** The branch on `origin` a batch is cut from and its pull request targets. */
    baseBranch: BranchName.default('main'),
    /** What a finished task's pull request does unless the task says otherwise. */
    landing: z.enum(ProjectLanding).default(DEFAULT_PROJECT_LANDING),
    /** The branch of origin new tasks land in when `landing` is `branch`; null otherwise. */
    landingBranch: BranchName.nullable().default(null),
    /**
     * `pull_request` delivery titles each PR `<prefix>: <batch title>`; null derives
     * `<type>(<scope>): <subject>` from the batch's tasks and the paths it changed.
     */
    prTitlePrefix: PrTitlePrefix.nullable().default(null),
    /**
     * A pass's pull request shows each signed-off page's before and after pictures, pushed to a
     * `10db-pictures/<pass>` branch of origin. Off by default: a picture can show the app's own data.
     */
    prPictures: z.boolean().default(false),
    /** New tasks ask the builder to check them once they land, unless a task says otherwise. */
    builderChecks: z.boolean().default(false),
    /** The account that pays; absent means the default account. */
    accountId: AccountId.optional(),
    /**
     * The account 10db moves the project to on its own near its account's usage limit. Claude Code
     * reports usage short of the limit only for a subscription, so on a keyed account only the hard
     * limit moves it.
     */
    fallbackAccountId: AccountId.nullable().default(null),
    /** The harness that runs on `accountId`; only with it. Absent leaves the account's own default. */
    harness: z.enum(Provider).optional(),
    /** The harness that runs on `fallbackAccountId`; only with it. */
    fallbackHarness: z.enum(Provider).optional(),
    /** The share of the account's usage limit at which the project hands off. */
    usageHandoffAt: UsageHandoffAt.default(USAGE_HANDOFF_AT),
    /** Command prefixes a lane runs without a permission card, beyond the gate command. */
    allowedCommands: AllowedCommands.default([]),
    /**
     * Lets the lane's sandboxed commands bind and connect on localhost, which opens every local port
     * to the lane; read when each session starts.
     */
    sandboxLoopback: z.boolean().default(false),
    /**
     * Gives the project's gate and lane commands the Docker socket. Docker can mount any host folder
     * into a container, so a command with it can reach outside the sandbox. Off for a new project;
     * 10db turns it on itself when the project is seen to need Docker.
     */
    sandboxDocker: z.boolean().default(false),
    /**
     * Where a new task works unless it says otherwise: a git worktree of its own, or the one
     * checkout. Left out, it is a separate copy wherever the project can run one (pull request
     * delivery, or local delivery with a gate command), and the one checkout otherwise. Asking for
     * copies on a local project with a gate command and `localCopies` left out turns copies on.
     */
    workspaceMode: z.enum(WorkspaceMode).optional(),
    /** Ignored directories of the main checkout a new worktree gets copies of. */
    worktreeSeed: WorktreeSeed.default(() => [...DEFAULT_WORKTREE_SEED]),
    /** Area and hazard names whose tasks are proposed a separate copy. */
    isolate: Isolate.default(() => [...DEFAULT_ISOLATE]),
    /**
     * Allows a separate copy for a task of a local-delivery project. Left out, it is on for a local
     * project with a gate command unless the project asks for the one checkout.
     */
    localCopies: z.boolean().optional(),
    /** Run when a copy is retired; optional, and a copy without one is retired with nothing to run. */
    copyTeardownCommand: z.string().min(1).max(PROJECT_COMMAND_MAX_CHARS).nullable().default(null),
    /** Left empty, the repository's own `up` target or script fills it (see `ProjectDto`). */
    appStartCommand: z.string().min(1).max(PROJECT_COMMAND_MAX_CHARS).nullable().default(null),
    /** Left empty, the repository's own `dev-login` target or script fills it. */
    devLoginCommand: z.string().min(1).max(PROJECT_COMMAND_MAX_CHARS).nullable().default(null),
    /** Whether a separate copy runs the start command for an app of its own. */
    copiesRunApp: z.boolean().default(false),
  })
  .refine((p) => p.nudgePct > p.handoffPct, {
    error: 'nudgePct must be above handoffPct',
    path: ['nudgePct'],
  })
  .refine((p) => p.landing !== ProjectLanding.Branch || p.landingBranch !== null, {
    error: NAME_LANDING_BRANCH,
    path: ['landingBranch'],
  })
  .refine((p) => p.harness === undefined || p.accountId !== undefined, {
    error: HARNESS_NEEDS_ACCOUNT,
    path: ['harness'],
  })
  .refine((p) => p.fallbackHarness === undefined || p.fallbackAccountId !== null, {
    error: FALLBACK_HARNESS_NEEDS_ACCOUNT,
    path: ['fallbackHarness'],
  })
  .refine((p) => p.precheckCommand === null || p.gateCommand !== null, {
    error: PRECHECK_NEEDS_GATE,
    path: ['precheckCommand'],
  })
  .refine((p) => p.generatedPaths.length === 0 || p.regenerateCommand !== null, {
    error: GENERATED_PATHS_NEED_COMMAND,
    path: ['regenerateCommand'],
  })
  .refine((p) => p.regenerateCommand === null || p.generatedPaths.length > 0, {
    error: REGENERATE_NEEDS_PATHS,
    path: ['generatedPaths'],
  })
  .refine((p) => atMostOneCatchAll(p.areas), { error: ONE_CATCH_ALL, path: ['areas'] })
  .superRefine((p, ctx) => {
    checkAreaRoles(p.areas, ctx);
  })
  .refine(
    (p) => {
      const { workspaceMode, localCopies } = resolvedPlacement(p);
      return (
        workspaceMode !== WorkspaceMode.Worktree ||
        p.delivery === Delivery.PullRequest ||
        (localCopies && p.gateCommand !== null)
      );
    },
    {
      error: LOCAL_COPY_DEFAULT_NEEDS,
      path: ['workspaceMode'],
    },
  )
  .transform((p) => ({ ...p, ...resolvedPlacement(p) }));
export type ProjectInput = z.input<typeof ProjectInput>;
export type ProjectConfig = z.output<typeof ProjectInput>;

/** Names the app address a dev login signs in on: the shared app's, or a separate copy's own. */
export const APP_URL_VARIABLE = 'TENDB_APP_URL';

/** Said when an app address names the daemon's own port: a page loaded there would reach 10db's API. */
export const APP_URL_IS_DAEMON =
  "That is 10db's own address: an app address names your dev server's port";

/** The port an app address reaches: the one it names, else its scheme's. */
export function appPortOf(url: string): number {
  const { port, protocol } = new URL(url);
  return port === '' ? (protocol === 'https:' ? 443 : 80) : Number(port);
}

/**
 * Whether the app address is on the port the daemon listens on. Every app address is a loopback
 * origin, so its port alone says it would reach the daemon's API.
 */
export function isDaemonAddress(appUrl: AppUrl, daemonPort: number): boolean {
  return appPortOf(appUrl) === daemonPort;
}

/**
 * A host the reviewer's browser may call, with an optional port, as the door's table writes a host. It goes
 * into a policy header, so nothing else parses: no scheme, path, space, comma or semicolon.
 */
export const GuestBrowserHost = z
  .string()
  .trim()
  .max(260)
  .regex(
    /^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(:[0-9]{1,5})?$/,
    'expected a host, such as api.example.com',
  );

/** A command the builder types for the project, such as its dev login; a blank one is no command. */
export const ProjectCommand = z
  .string()
  .max(PROJECT_COMMAND_MAX_CHARS)
  .transform((c) => (c.trim() === '' ? null : c));

/**
 * A CSS selector that is showing once a page of the app has loaded (Settings › App Preview's ready
 * selector); a blank one is none. `>>` chains another selector engine's parts, so it is refused: it
 * reaches the browser only as plain CSS.
 */
const ReadySelector = z
  .string()
  .max(500)
  .refine((s) => !s.includes('>>'), 'a ready selector is plain CSS')
  .transform((s) => (s.trim() === '' ? null : s.trim()));

export const ProjectDto = z.object({
  id: ProjectId,
  name: z.string(),
  /** Kinds of question whose answers often overturn the lane's guess, shown as a hint when writing a task. */
  authoringPrompts: z.array(AuthoringPrompt).default([]),
  repoPath: z.string(),
  /** The builder's uploaded icon; null shows the name's initials. */
  icon: ProjectIcon.nullable(),
  /** When the builder archived the project; null while it is live. */
  archivedAt: Timestamp.nullable(),
  gateCommand: z.string().nullable(),
  changedCheckCommand: z.string().nullable(),
  /** Runs in place of the gate when the base has required checks; null keeps the gate. */
  precheckCommand: z.string().nullable(),
  /** Files and folders a base merge takes from the base's side; empty when the project has none. */
  generatedPaths: z.array(z.string()),
  /** Rebuilds `generatedPaths` after the merge step; set whenever they are. */
  regenerateCommand: z.string().nullable(),
  areas: z.array(AreaDef),
  hazards: z.array(HazardDef),
  maxLanes: z.int(),
  /** The harness the project runs on each account it uses; an account with no entry runs its kind's first. */
  harnesses: ProjectHarnesses,
  accountId: AccountId,
  /** The account the project left for its usage limit; 10db offers to move it back once that limit resets. */
  movedFromAccountId: AccountId.nullable(),
  /**
   * When that limit resets, as the pause or the session reported it: when 10db asks about the move
   * back. Null with a `movedFromAccountId` when nobody said; 10db then asks after its default pause.
   */
  moveBackAt: Timestamp.nullable(),
  /**
   * The move was caused by a usage limit, so 10db moves the project back by itself once the limit has
   * reset. False for a move the builder made by hand: 10db then asks.
   */
  moveBackAutomatic: z.boolean(),
  fallbackAccountId: AccountId.nullable(),
  usageHandoffAt: z.number(),
  handoffPct: z.int(),
  nudgePct: z.int(),
  humanWaitMinutes: z.int(),
  defaultRigor: z.enum(Rigor),
  budgetCeiling: z.number().nullable(),
  /** A daemon without the policy answers none, which reads as never. */
  flakeQuarantineAfter: z.int().nullable().default(null),
  autoCeilingUsd: z.number(),
  autoCeilingShare: z.number(),
  autoCeilingSessions: z.int(),
  /** A daemon without the lane pull answers neither, which reads as off. */
  autoStart: z.boolean().default(false),
  autoStartPerDay: z.int().default(AUTO_START_PER_DAY_DEFAULT),
  /** A daemon that can't answer from records says nothing, which reads as off. */
  answerFromRecords: z.boolean().default(false),
  delivery: z.enum(Delivery),
  baseBranch: z.string(),
  /** How the base lands pull requests, read from GitHub; `unknown` until read. */
  landingProtection: z.enum(LandingProtection).default(LandingProtection.Unknown),
  landing: z.enum(ProjectLanding),
  landingBranch: z.string().nullable(),
  prTitlePrefix: z.string().nullable(),
  prPictures: z.boolean(),
  builderChecks: z.boolean(),
  allowedCommands: z.array(z.string()),
  sandboxLoopback: z.boolean(),
  sandboxDocker: z.boolean(),
  /**
   * True once the builder has set `sandboxDocker` by hand to off: 10db then never turns it on by
   * itself. Setting it on by hand clears this.
   */
  sandboxDockerOptOut: z.boolean(),
  /**
   * The builder's Claude settings JSON, passed to every Claude lane of the project as inline settings
   * with 10db's own keys kept (`TENDB_CLAUDE_KEYS`); null for none.
   */
  claudeHarnessSettings: z.string().nullable(),
  /**
   * The Codex features the builder switched for every Codex lane of the project, with 10db's own
   * features kept; null for none.
   */
  codexHarnessSettings: CodexHarnessSettings.nullable(),
  /**
   * The placement a new task gets unless it names one or its areas propose a copy; changing it
   * moves no existing task. Each task's own placement is `TaskDto.workspaceMode`.
   */
  workspaceMode: z.enum(WorkspaceMode),
  worktreeSeed: z.array(z.string()),
  /** Area and hazard names whose tasks are proposed a separate copy. */
  isolate: z.array(z.string()),
  /** Allows a separate copy for a task of a local-delivery project. */
  localCopies: z.boolean(),
  /**
   * Run when a copy is retired; null when the project has none. It, `appStartCommand` and
   * `devLoginCommand` are each one command for the folder and for copies. Each is told `TENDB_PLACE`
   * (`folder` or `copy`: branch on it), `TENDB_APP_URL` and `PORT`, and in a copy `TENDB_COPY_ID` (a fixed 12-hex
   * token, unset in the folder) and
   * `TENDB_COPY_NAME`, the copy's readable name, for what a person sees (compose projects, databases,
   * volumes).
   */
  copyTeardownCommand: z.string().nullable(),
  /**
   * Whether a separate copy runs `appStartCommand` for an app of its own, so its pictures are taken
   * there before the work lands (`copyStartCommand`). False: they wait for the landing.
   */
  copiesRunApp: z.boolean(),
  /**
   * What the committed `10db.json` says; absent when there is none. The three commands above and
   * `copiesRunApp` already have it applied (`overlayProjectFile`).
   */
  repoFile: ProjectRepoFileDto.optional(),
  /** Where the builder's dev server answers; null when the project has not said. */
  appUrl: AppUrl.nullable(),
  /** Prints a URL or path on the app's address that signs a browser in; null when the app needs none. */
  devLoginCommand: z.string().nullable(),
  /**
   * A CSS selector that shows once a page of the app has loaded. When set, a picture waits for it
   * instead of looking for loaders and animations; null when the project has not said.
   */
  readySelector: z.string().nullable(),
  /**
   * Serves the app at its address while a UI Workbench pass is open, run by 10db under the gate's
   * sandbox in the project's folder; null when the builder runs the dev server.
   */
  previewCommand: z.string().nullable(),
  /**
   * Brings the project's dev stack up (Ampsio's `make up`): run once by 10db, in the project's folder
   * under the gate's sandbox with Docker allowed, when a picture or the dev login finds nothing
   * answering at the app address. With `copiesRunApp` a copy runs it too, and may print its app's
   * address last. It is expected to return once the stack is started; null when the builder keeps the
   * stack up.
   */
  appStartCommand: z.string().nullable(),
  /**
   * Applies pending migrations to the project's dev database (`pnpm db:migrate`): run by 10db in the
   * project's folder under the gate's sandbox after a landing brings migration files; null when the
   * builder has not said how the project migrates.
   */
  migrateCommand: z.string().nullable(),
  /** Hosts a reviewer's browser may call from a shared copy. */
  guestBrowserHosts: z.array(z.string()),
  /** How a shared copy is shown; a project that declared none reads as the defaults. */
  guestAdapter: GuestAdapter,
  /** The viewports and themes each page's pictures are taken in. */
  screens: ScreensMatrix,
  /** Page names the builder left out of a Workbench rebuild: the setup never counts them as new. */
  leftOutPages: z.array(z.string()),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type ProjectDto = z.infer<typeof ProjectDto>;

/**
 * An area split into `into` in the same patch that replaces the project's areas: every open task that names
 * `from` names every `into` area instead, so no task loses a file. `into` names areas of that patch's list.
 */
export const AreaSplit = z.object({ from: AreaName, into: z.array(AreaName).min(2) });
export type AreaSplit = z.infer<typeof AreaSplit>;

/** Fields the builder can change after creation; the nudge/handoff rule is checked against the merged values. */
export const ProjectPatch = z
  .object({
    name: z.string().min(1),
    gateCommand: z.string().min(1).nullable(),
    changedCheckCommand: z.string().min(1).nullable(),
    /** Refused while the project (after this patch) has no gate command. */
    precheckCommand: z.string().min(1).nullable(),
    /** Replaces the generated paths; refused without a regenerate command. */
    generatedPaths: GeneratedPaths,
    /** Rebuilds the generated paths under the gate's sandbox; null forgets it, and the paths with it only if sent too. */
    regenerateCommand: z.string().min(1).max(PROJECT_COMMAND_MAX_CHARS).nullable(),
    maxLanes: z.int().min(1).max(16),
    handoffPct: z.int().min(5).max(95),
    nudgePct: z.int().min(6).max(98),
    humanWaitMinutes: z.int().min(1).max(240),
    defaultRigor: z.enum(Rigor),
    /** The most a task may cost, in USD, compared with a profile's AA cost per task; null for no ceiling. */
    budgetCeiling: z.number().positive().nullable(),
    flakeQuarantineAfter: z.int().min(2).max(20).nullable(),
    autoCeilingUsd: z.number().positive(),
    autoCeilingShare: z.number().positive().max(1),
    autoCeilingSessions: z.int().min(1),
    /** Off stops new pulls; running work is left alone. */
    autoStart: z.boolean(),
    autoStartPerDay: z.int().min(1),
    answerFromRecords: z.boolean(),
    delivery: z.enum(Delivery),
    baseBranch: BranchName,
    landing: z.enum(ProjectLanding),
    /** The branch new tasks land in when `landing` is `branch`; a `landing` that is not `branch` forgets it. */
    landingBranch: BranchName.nullable(),
    prTitlePrefix: PrTitlePrefix.nullable(),
    prPictures: z.boolean(),
    /** The default for new tasks; it moves no existing task. */
    builderChecks: z.boolean(),
    /** Replaces the project's areas; one that a running task holds can't be removed or renamed. */
    areas: z.array(AreaDef.extend({ globs: z.array(PathPattern).min(1) })).min(1),
    /** Replaces the project's hazards, commands included. */
    hazards: z.array(HazardDef.extend({ globs: z.array(PathPattern).min(1) })),
    /** Moves the project to another account; work in flight follows at each lane's next session. */
    accountId: AccountId,
    fallbackAccountId: AccountId.nullable(),
    /** The harness that runs on `accountId`; only with it. The store sets the project's entry for that account. */
    harness: z.enum(Provider),
    /** The harness that runs on `fallbackAccountId`; only with a non-null one. */
    fallbackHarness: z.enum(Provider),
    /**
     * The account and backup the draft showed. A patch that changes either or a harness carries both when it
     * comes from a draft, and the store refuses it if the project has moved since.
     */
    expectedAccountId: AccountId,
    expectedFallbackAccountId: AccountId.nullable(),
    usageHandoffAt: UsageHandoffAt,
    allowedCommands: AllowedCommands,
    sandboxLoopback: z.boolean(),
    /** Setting it off records the builder's choice, which 10db's own turning on never overrides. */
    sandboxDocker: z.boolean(),
    /** Replaces the Claude harness settings, kept as typed; null forgets them. Lanes take them at their next session. */
    claudeHarnessSettings: ClaudeHarnessSettingsText.nullable(),
    /** Replaces the Codex feature switches; null forgets them. Lanes take them at their next session. */
    codexHarnessSettings: CodexHarnessSettings.nullable(),
    /** The default for new tasks; it can change while work runs, and moves no existing task. */
    workspaceMode: z.enum(WorkspaceMode),
    worktreeSeed: WorktreeSeed,
    isolate: Isolate,
    localCopies: z.boolean(),
    /** Blank or null forgets it. */
    copyTeardownCommand: ProjectCommand.nullable(),
    /** Whether a separate copy runs the start command for an app of its own. */
    copiesRunApp: z.boolean(),
    /** Where Open Page goes; null forgets it. */
    appUrl: AppUrl.nullable(),
    /** Run under the gate's sandbox before pictures; blank or null forgets it. */
    devLoginCommand: ProjectCommand.nullable(),
    /** What shows once a page has loaded, as plain CSS; blank or null forgets it. */
    readySelector: ReadySelector.nullable(),
    /** Run under the gate's sandbox while a pass is open; blank or null forgets it. */
    previewCommand: ProjectCommand.nullable(),
    /** Run once, under the gate's sandbox with Docker allowed, when the app address is down; blank or null forgets it. */
    appStartCommand: ProjectCommand.nullable(),
    /** Run under the gate's sandbox in the project's folder after a landing brings migrations; blank or null forgets it. */
    migrateCommand: ProjectCommand.nullable(),
    /** Replaces the hosts the reviewer's browser may call. */
    guestBrowserHosts: z.array(GuestBrowserHost).max(100),
    /** Replaces the adapter; a field left out takes its default. */
    guestAdapter: GuestAdapter,
    screens: ScreensMatrix,
    /** Replaces the page names left out of a rebuild. */
    leftOutPages: z.array(AreaName).max(200),
    /** Areas split by this patch's `areas`, whose open tasks are retagged in the same write. */
    areaSplits: z.array(AreaSplit).min(1),
    /** Workbench Apply's proposal source; ordinary project saves omit it. */
    workbenchRevision: z.string().regex(/^[a-f\d]{64}$/u),
  })
  .partial()
  .refine((p) => Object.keys(p).some((key) => key !== 'workbenchRevision'), {
    error: 'Change at least one field',
  })
  .refine((p) => p.workbenchRevision === undefined || p.accountId === undefined, {
    error: 'Save an account change separately from Workbench setup.',
    path: ['accountId'],
  })
  .refine(
    (p) =>
      p.generatedPaths === undefined ||
      p.regenerateCommand === undefined ||
      p.generatedPaths.length === 0 ||
      p.regenerateCommand !== null,
    { error: GENERATED_PATHS_NEED_COMMAND, path: ['regenerateCommand'] },
  )
  .refine(
    (p) =>
      p.generatedPaths === undefined ||
      p.regenerateCommand === undefined ||
      p.regenerateCommand === null ||
      p.generatedPaths.length > 0,
    { error: REGENERATE_NEEDS_PATHS, path: ['generatedPaths'] },
  )
  .refine((p) => p.harness === undefined || p.accountId !== undefined, {
    error: HARNESS_NEEDS_ACCOUNT,
    path: ['harness'],
  })
  .refine((p) => p.fallbackHarness === undefined || (p.fallbackAccountId ?? null) !== null, {
    error: FALLBACK_HARNESS_NEEDS_ACCOUNT,
    path: ['fallbackHarness'],
  })
  .refine((p) => atMostOneCatchAll(p.areas), { error: ONE_CATCH_ALL, path: ['areas'] })
  .superRefine((p, ctx) => {
    checkAreaRoles(p.areas, ctx);
  })
  .refine(
    (p) => {
      const names = [...(p.areas ?? []), ...(p.hazards ?? [])].map((d) => d.name);
      return new Set(names).size === names.length;
    },
    { error: 'An area or hazard name is used twice', path: ['areas'] },
  )
  .refine(
    (p) =>
      p.areaSplits === undefined ||
      (p.areas !== undefined &&
        p.areaSplits.every((split) =>
          split.into.every((name) => p.areas?.some((a) => a.name === name) === true),
        )),
    { error: 'A split names an area the new list lacks', path: ['areaSplits'] },
  );
export type ProjectPatch = z.infer<typeof ProjectPatch>;

export const TaskInput = z.object({
  title: Title,
  why: Why.default(''),
  description: z.string().default(''),
  /** None when the builder leaves them for later, which only the window's own New Task may (`WindowTaskInput`). */
  acceptanceCriteria: z.array(z.string().min(1)),
  areas: z.array(Name).min(1),
  dependsOn: z.array(TaskId).default([]),
  /** The builder's rigor for the task; null leaves it to the project's default and the task's kinds. */
  rigor: z.enum(Rigor).nullable().default(null),
  kinds: z.array(TaskKind).default([]),
  /** The builder's effort for every step of the task; null is no pin. */
  effortPin: z.enum(Effort).nullable().default(null),
  /** The builder's model for every step of the task; null leaves routing to decide. */
  modelSetting: ModelSetting.nullable().default(null),
  /** Where the work lands; absent starts from what the project does by default. */
  landing: TaskLanding.optional(),
  /** Where the task works; absent takes the project's default. A copy needs pull request delivery. */
  workspaceMode: z.enum(WorkspaceMode).optional(),
  /** The builder checks the task once it lands; absent takes the project's default. Nothing waits on it. */
  builderChecks: z.boolean().optional(),
  /** The tracker issue the task was made from; one issue is one task in a project. */
  external: ExternalLink.optional(),
});
export type TaskInput = z.input<typeof TaskInput>;
export type TaskConfig = z.output<typeof TaskInput>;

/**
 * What a create request carries: a `TaskInput` whose areas may be left out or empty. The daemon fills
 * them (the judge's pick, else the project's catch-all) before the task is stored, so a stored task
 * always has at least one. A criterion that only names a process is refused here and not in `TaskInput`,
 * which the store also parses copies of older tasks with.
 */
export const NewTaskInput = TaskInput.extend({
  acceptanceCriteria: refuseProcessOnly(TaskInput.shape.acceptanceCriteria.min(1)),
  areas: z.array(Name).default(() => []),
});
export type NewTaskInput = z.input<typeof NewTaskInput>;

/**
 * What the window's New Task sends: the builder may leave the criteria for later, when 10db suggests some in the
 * task's chat. An agent that files a task has just been told what it is for, so it never may.
 */
export const WindowTaskInput = NewTaskInput.extend({
  acceptanceCriteria: refuseProcessOnly(TaskInput.shape.acceptanceCriteria),
});

/** Why Auto-start passes over a task linked to a Linear issue, by 10db's last read of that issue. */
export const AutoStartHold = z.object({
  /** The issue's next step says the work is planned first. */
  planFirst: z.boolean(),
  /** The keys of the issues that block it in Linear and are neither done nor cancelled. */
  blockedBy: z.array(z.string().min(1)),
});
export type AutoStartHold = z.infer<typeof AutoStartHold>;

/** Why a task in the Blocked column is there, and what moves it. */
export const BlockedReason = z.object({
  why: z.string().min(1),
  /** The action that moves the task, or that it moves by itself. */
  next: z.string().min(1),
  /** When it moves by itself; absent when it needs an action or the time is not known. */
  until: Timestamp.optional(),
  /** Its failed run is one Retry can never take again, so Start runs the task in a new one. */
  startAgain: z.literal(true).optional(),
});
export type BlockedReason = z.infer<typeof BlockedReason>;

/** Why a dependency still holds up the task that waits on it. */
export const DependencyHold = {
  Unfinished: 'unfinished',
  /** It finished, and its work is not on the base yet. */
  Unlanded: 'unlanded',
  /** It, or its latest run, was cancelled. */
  Cancelled: 'cancelled',
  /** Its latest run failed. */
  Failed: 'failed',
  /** It finished, but its pull request closed without merging or its batch was abandoned. */
  Unmerged: 'unmerged',
} as const;
export type DependencyHold = (typeof DependencyHold)[keyof typeof DependencyHold];

/** A dependency that is not done, as the task that waits on it names it. */
export const UnmetDependency = z.object({
  taskId: TaskId,
  title: z.string(),
  hold: z.enum(DependencyHold),
});
export type UnmetDependency = z.infer<typeof UnmetDependency>;

/** A title longer than this gets a short one for its card; a shorter one is read at a glance as it is. */
export const LONG_TITLE_OVER = 45;
export const SHORT_TITLE_MAX = 40;

/** A merged pull request that appears to have done a task's work: nothing is settled until the builder says. */
export const MaybeDoneBy = z.object({ url: z.url(), title: z.string() });
export type MaybeDoneBy = z.infer<typeof MaybeDoneBy>;

export const TaskDto = z.object({
  id: TaskId,
  projectId: ProjectId,
  /** The task's one name: the plain-words what, shown everywhere and the source of the pull request title. */
  title: z.string(),
  /**
   * A few words a glance can read, for the Board's cards. Absent while the title is short enough to be its own
   * (`LONG_TITLE_OVER`), and until a long one has been given a name.
   */
  shortTitle: z.string().optional(),
  /** One sentence on why the task matters; empty when none was written. */
  why: z.string(),
  description: z.string(),
  acceptanceCriteria: z.array(z.string()),
  /** Who checks each criterion and when: advice, never a block. */
  criterionMarks: z.array(CriterionMark).default([]),
  /**
   * How many criteria the task has, set on a task read from the project's list (`TaskRowDto`), where
   * `acceptanceCriteria` is left out; absent on the task's own read, where it is `acceptanceCriteria.length`.
   */
  criteriaCount: z.number().optional(),
  /**
   * Set while the builder has yet to say what done means: they wrote the task and it has no acceptance criteria. A
   * proposal they accepted, a goal's task or a follow-up a step filed may have none and owes none. Auto-start leaves
   * it alone.
   */
  criteriaOwed: z.literal(true).optional(),
  /**
   * Set on a live task read from the project's list when its project works from Linear and the task reports to
   * no issue, its own or its source's: the Board marks it. Absent otherwise, and on the task's own read.
   */
  linearUnlinked: z.literal(true).optional(),
  /**
   * How many files and links the task carries, set on a live task read from the project's list when it has
   * any: the Board's paperclip. Absent otherwise, and on the task's own read, whose drawer lists them.
   */
  attachmentCount: z.number().int().min(1).optional(),
  /**
   * How deep the task sits in a chain of prerequisites 10db filed by itself: 1 for a prerequisite of a task
   * filed any other way, 2 for a prerequisite of that one, and so on. Set on a live task read from the
   * project's list when 10db filed it as a prerequisite; absent otherwise, and on the task's own read.
   */
  prerequisiteDepth: z.number().int().min(1).optional(),
  /**
   * Set on a live task read from the project's list when Auto-start passes over it for what its own Linear
   * issue says; the builder's Start still runs it. Absent otherwise, and on the task's own read.
   */
  autoStartHold: AutoStartHold.optional(),
  /**
   * The merged pull request that did this task outside its own runs: it named the task, or the builder or an agent
   * they asked said so. Absent otherwise.
   */
  doneByPr: z.url().optional(),
  /**
   * Set on an open task that a merged pull request appears to have done already: Auto-start leaves it alone, and the
   * builder marks it done or starts it anyway. Absent otherwise.
   */
  maybeDoneBy: MaybeDoneBy.optional(),
  areas: z.array(z.string()),
  /** The rigor set on the task; null follows the project's default and the task's kinds. */
  rigor: z.enum(Rigor).nullable(),
  /** The rigor the task runs at: its own or the project's, never below its kinds' minimum. */
  effectiveRigor: z.enum(Rigor),
  /** Who set the task's own rigor; null while it has none. */
  rigorSource: z.enum(RigorSource).nullable(),
  /**
   * Where the rigor the task runs at comes from: the stored source when it has a rigor of its own, `rules`
   * when its kinds raised it, else `default` (the project's).
   */
  effectiveRigorSource: z.enum(EffectiveRigorSource),
  /** Why the effective rigor is what it is, as a sentence; the reason given, or what the rules or default did. */
  effectiveRigorReason: z.string().nullable(),
  /** Keys of kinds taken off the task by hand, which no rule or judge puts back. */
  kindsOff: z.array(z.string()),
  /**
   * True while no judge answer has been applied to the task: sizing was by rules alone, because there is
   * no Decisions account, the judge is off, or its answer has not come.
   */
  sizedByRules: z.boolean(),
  kinds: z.array(TaskKind),
  /** The builder's effort for every step of the task; null is no pin. */
  effortPin: z.enum(Effort).nullable(),
  /** The builder asked to check the task: its criteria go on the QA checklist once it lands. */
  builderChecks: z.boolean(),
  landing: TaskLanding,
  /**
   * Where the task runs when it is next started: the project's checkout (`shared`, "Your folder")
   * or a git worktree of its own (`worktree`, "Separate copy"). Meaningful only while the task can
   * be started; after that its batch says where it ran.
   */
  workspaceMode: z.enum(WorkspaceMode),
  /** Why the placement was proposed ("touches migrations"); null when it was chosen or defaulted. */
  placementReason: z.string().nullable(),
  status: z.enum(TaskStatus),
  boardOrder: z.number(),
  boardColumnId: BoardColumnId.nullable(),
  dependsOn: z.array(TaskId),
  /** The dependencies that are not done, set on an open task that has one; absent otherwise. */
  unmetDependencies: z.array(UnmetDependency).min(1).optional(),
  boardStatus: z.enum(BoardStatus),
  /** Set only while `boardStatus` is Blocked. */
  blocked: BlockedReason.optional(),
  workstreamId: WorkstreamId.nullable(),
  /** The goal the task belongs to; absent or null for a task on its own. */
  goalId: GoalId.nullable().optional(),
  /**
   * The landing the task belongs to (Shape spec §10.4): tasks that share one start into one batch,
   * so one pull request. Absent or null for a task that lands alone.
   */
  landingGroupId: LandingGroupId.nullable().optional(),
  /** The Workbench pass the task is in; absent or null for a task outside every pass. */
  passId: PassId.nullable().optional(),
  /**
   * Whether the task holds work saved from a Workbench pass it was taken out of, which its next start
   * puts back; absent or false for none.
   */
  keptWork: z.boolean().optional(),
  /** The tracker issue the task was made from; absent or null for a task made by hand. */
  external: ExternalLink.nullable().optional(),
  /** The builder's own model setting for this task; null is no override, and Automatic is a setting. */
  modelSetting: ModelSetting.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type TaskDto = z.infer<typeof TaskDto>;

/** The fields of a task the builder can change; each is optional in a patch. */
export const TaskPatchFields = z.object({
  title: Title,
  /** An empty string clears it. */
  why: Why,
  description: z.string(),
  acceptanceCriteria: z.array(z.string().min(1)).min(1),
  rigor: z.enum(Rigor).nullable(),
  kinds: z.array(TaskKind),
  /** Keys of kinds taken off the task by hand. */
  kindsOff: z.array(HyphenatedKey),
  effortPin: z.enum(Effort).nullable(),
  /** Replaces the task's areas; only while none of its runs holds a claim, and only with the project's own. */
  areas: z.array(Name).min(1),
  /** Replaces what the task waits on, the project's own tasks only; only while its run is not active. */
  dependsOn: z.array(TaskId),
  /** Can change after the task landed: its criteria then go on the QA checklist, or come off it unticked. */
  builderChecks: z.boolean(),
});

/**
 * `workspaceMode` changes only while the task could be started (it is open and its latest run is
 * not active), and only in a project that delivers by pull request.
 */
export const TaskPatch = TaskPatchFields.extend({
  landing: TaskLanding,
  workspaceMode: z.enum(WorkspaceMode),
  /** Null removes the task's override. */
  modelSetting: ModelSetting.nullable(),
})
  .partial()
  .refine((p) => Object.keys(p).length > 0, {
    error: 'Change at least one field',
  });
export type TaskPatch = z.infer<typeof TaskPatch>;

/**
 * A patch an agent writes (the 10db-task CLI, the builder's `edit_task`): a criterion that only names a process is
 * refused. `TaskPatch` takes one, because an Undo and the task drawer send a task's stored criteria back.
 */
export const AuthoredTaskPatch = TaskPatch.superRefine((patch, ctx) => {
  const problem = processOnlyProblem(patch.acceptanceCriteria ?? []);
  if (problem !== null)
    ctx.addIssue({ code: 'custom', path: ['acceptanceCriteria'], message: problem });
});

/** What the runner does the next time the workstream gets a lane. */
export const NextAction = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('start') }),
  z.object({ kind: z.literal('continue_from_handoff'), handoffId: HandoffId }),
  z.object({
    kind: z.literal('resume'),
    providerSessionId: z.string().min(1),
    reason: z.string().min(1),
  }),
  z.object({
    kind: z.literal('answer'),
    inboxId: InboxItemId,
    providerSessionId: z.string().min(1).nullable(),
  }),
  z.object({
    kind: z.literal('fix'),
    evidenceId: EvidenceId,
    /** The provider session to resume for the fix; null runs it fresh. A stored action without it reads null. */
    providerSessionId: z.string().min(1).nullable().default(null),
  }),
  /**
   * A builder message from the task's thread to act on: the provider session is resumed and handed
   * it, or, with none, a fresh session starts from the thread's digest and then the message.
   */
  z.object({
    kind: z.literal('feedback'),
    messageId: TaskMessageId,
    providerSessionId: z.string().min(1).nullable(),
  }),
  /** The step ended with these changes in its claims uncommitted; the next session commits them. */
  z.object({ kind: z.literal('uncommitted'), paths: z.array(z.string().min(1)).min(1) }),
  /**
   * 10db merged the batch's base into the branch and git left conflict markers in these files; the
   * next session resolves them and commits, and 10db runs the gate on the merged branch.
   */
  z.object({
    kind: z.literal('merge'),
    base: z.string().min(1),
    paths: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    kind: z.literal('verify'),
    /** The paths the step was last sent back to commit, when the session that just ended was sent for them. */
    sentBack: z.array(z.string().min(1)).optional(),
    /**
     * Set when this run is its card's turn to gate while the base branch is red: the `base_red` card
     * it was held on. A restart that finds it keeps the turn, so no other held run gates beside it.
     */
    baseRed: InboxItemId.optional(),
  }),
  /**
   * The gate failed only on failures the base branch already has: the run waits for the base to
   * change, on one card per project and branch, and no attempt is counted. `heldAt` is the base tip
   * the failure was judged against, `keys` are the failures the run was held for.
   */
  z.object({
    kind: z.literal('base_red'),
    inboxId: InboxItemId,
    heldAt: z.string().min(1),
    branch: z.string().min(1),
    keys: z.array(z.string().min(1)).max(10),
  }),
  /**
   * Rerun a step a reviewer rejected; the rejecting step's notes are in its result. With a
   * `providerSessionId` the step's own session is resumed to fix it; without one a fresh session starts.
   */
  z.object({
    kind: z.literal('revise'),
    reviewStep: z.int().min(0),
    providerSessionId: z.string().min(1).nullable().default(null),
  }),
  /** The work is done and the project has no gate: the builder approves it or sends it back. */
  z.object({ kind: z.literal('builder_review'), inboxId: InboxItemId }),
  /** The plan is done and the rigor's row asks the builder to approve it: `inboxId` is the `plan` card. */
  z.object({ kind: z.literal('plan_approval'), inboxId: InboxItemId }),
  /**
   * A page of a Workbench pass is Ready, or its turn failed: the builder looks at it and writes again
   * or signs it off. `inboxId` names the Ready `check` item or the failed turn's `flag`.
   */
  z.object({ kind: z.literal('pass_review'), inboxId: InboxItemId }),
  /**
   * The run ended holding only its branch on `inboxId`; only that card's answer, Cancel or its batch
   * leaving it out moves it.
   */
  z.object({
    kind: z.literal('held'),
    cause: z.enum(HoldCause),
    inboxId: InboxItemId,
    providerSessionId: z.string().min(1).nullable(),
  }),
]);
export type NextAction = z.infer<typeof NextAction>;

/** What kind of next action a workstream has, without its fields. */
export const NextActionKind = z.enum(NextAction.options.map((o) => o.shape.kind.value));
export type NextActionKind = z.infer<typeof NextActionKind>;

/** The longest `Notice.line`: one line on a task's card. */
export const NOTICE_LINE_MAX = 500;
/** The longest `Notice.body`, shown in the drawer. */
export const NOTICE_BODY_MAX = 8000;
/** The longest `Notice.record`: what 10db keeps with a notice for itself, never shown. */
export const NOTICE_RECORD_MAX = 100_000;

/**
 * Something a task's card and drawer say about the task or its batch that asks the builder nothing:
 * 10db is waiting for another task's claim, or the batch's branch can't take its base yet. It stands
 * until its cause is gone and raises no Inbox card (`decisions/2026-10-31-notices-not-cards.md`).
 */
export const Notice = z.object({
  /** What the notice is about; a later notice with the same key in the same place replaces it. */
  key: z.string().min(1).max(200),
  /** `warning` is something the builder may need to act on, `info` is 10db waiting on its own. */
  tone: z.enum(['info', 'warning']),
  /** The one line a task's card shows. */
  line: z.string().min(1).max(NOTICE_LINE_MAX),
  /** What the drawer shows under the line: who, why, and what to do about it. */
  body: z.string().max(NOTICE_BODY_MAX),
  /**
   * What 10db keeps with the notice to read back after a restart (JSON, say). It is not display text:
   * no card or drawer shows it, and `fitNotice` never cuts it into something that no longer parses.
   */
  record: z.string().max(NOTICE_RECORD_MAX).optional(),
});
export type Notice = z.infer<typeof Notice>;

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${cutWhole(text, max - 1)}…`;
}

/**
 * The notice cut to what `Notice` allows, ending in an ellipsis where it was cut: a gh error or a long
 * list of paths must not make the batch or run that holds it fail to parse.
 */
export function fitNotice(notice: Notice): Notice {
  const { record, ...shown } = notice;
  return {
    ...shown,
    line: cut(notice.line, NOTICE_LINE_MAX),
    body: cut(notice.body, NOTICE_BODY_MAX),
    // A cut record would no longer parse and could read as another one: a record too long is left off.
    ...(record !== undefined && record.length <= NOTICE_RECORD_MAX ? { record } : {}),
  };
}

/** What 10db is doing about a failed run it is to finish itself. */
export const RunStopState = {
  /** Working out why it stopped; it then tries again or gives up. */
  Working: 'working',
  /** It gave up, and the work so far is kept. */
  Parked: 'parked',
} as const;
export type RunStopState = (typeof RunStopState)[keyof typeof RunStopState];

export const RunStop = z.object({
  state: z.enum(RunStopState),
  /** Why 10db gave up, in the builder's words; null while it works on it. */
  why: z.string().nullable(),
  /** How many times 10db tried the run again by itself. */
  tries: z.int().nonnegative(),
});
export type RunStop = z.infer<typeof RunStop>;

export const WorkstreamDto = z.object({
  id: WorkstreamId,
  taskId: TaskId,
  taskTitle: z.string(),
  projectId: ProjectId,
  /** The batch it runs in; null in local delivery. */
  batchId: BatchId.nullable(),
  state: z.enum(WorkstreamState),
  /** The running session was asked to hand off and has not yet; only a `RUNNING` run is ever handing off. */
  handingOff: z.boolean().default(false),
  nextAction: NextAction,
  attempt: z.int(),
  recoveryAttempts: z.int(),
  model: z.string(),
  effort: z.enum(Effort),
  steps: z.array(WorkstreamStep),
  stepIndex: z.int().min(0),
  currentSessionId: SessionId.nullable(),
  sessionCount: z.int(),
  contextPct: z.number().nullable(),
  pausedUntil: Timestamp.nullable(),
  failureReason: z.string().nullable(),
  /**
   * What kind of failure `failureReason` describes; null when it has not failed or failed before kinds were kept.
   * Any string parses: a kind from a newer daemon must not fail the whole workstream list, and the desktop
   * gives a kind it doesn't know the generic line. The daemon only writes a `WorkstreamFailure`.
   */
  failureKind: z.string().nullable().default(null),
  /** Set only on a failed run 10db finishes itself, so a run it has in hand never reads as the builder's. */
  stopped: RunStop.nullable().default(null),
  lastActivityAt: Timestamp.nullable(),
  /** When the builder put it first in line; null for a workstream that waits in the order it started. */
  runNextAt: Timestamp.nullable(),
  /** What the run is waiting for or held by besides the builder, such as another task's hazard claim. */
  notice: Notice.nullable().default(null),
  /**
   * What a queued run waits for, as the scheduler's last tick found it; null for a run that is not
   * queued, or one no tick has passed over since the daemon started.
   */
  wait: QueueWait.nullable().default(null),
  /**
   * Who the task's question is out with, and since when: set only while its card has a sent send that has
   * not come back, so the line never contradicts the Inbox's Open tab. The builder's own wait is not this.
   */
  waitingOn: z
    .object({ names: z.array(z.string()), since: Timestamp })
    .nullable()
    .default(null),
  /**
   * Whether a note told this run's session that its commits were reverted by Ship without it (a Retry
   * or a start that joined the batch wrote it), and that revert still stands: false once Ship without
   * it finds none on the branch. The notice slot can't say so: a joined run holds none, and a wait can
   * replace one. The failure line reads it to say where Retry restarts the run.
   */
  revertTold: z.boolean().default(false),
  /** The run was made while its project ran a Linear project to done; stamped once, when the run is made. */
  loop: z.boolean().default(false),
  /** When Auto-start's lane pull started the run; null for a run anything else started. */
  pulledAt: Timestamp.nullable().default(null),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type WorkstreamDto = z.infer<typeof WorkstreamDto>;

/**
 * A run as the run list holds it: everything but its steps. The steps carry each step's result and report,
 * most of a run's bytes, so a list of every run reads without them; a view that says something from the steps
 * reads the one run (`GET /workstreams/:id`).
 */
export const WorkstreamSummaryDto = WorkstreamDto.omit({ steps: true });
export type WorkstreamSummaryDto = z.infer<typeof WorkstreamSummaryDto>;

/** The longest answer label a card shows; the label is its button, and the description says the rest. */
export const INBOX_OPTION_LABEL_MAX = 80;

export const InboxOption = z.object({
  label: z.string().min(1).max(INBOX_OPTION_LABEL_MAX),
  description: z.string(),
  /** Whether what the answer does can be taken back; absent for an answer that only records something. */
  undo: z.enum(['yes', 'no']).optional(),
  /** The answer needs the builder's note, and the card says so before the click. */
  needsNote: z.boolean().optional(),
});
export type InboxOption = z.infer<typeof InboxOption>;

/** The first `max` UTF-16 code units of `text`, never ending in the first half of a surrogate pair. */
export function cutWhole(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}

/** `text` cut to at most `room` characters, ending in an ellipsis when it was cut. */
export function clipText(text: string, room: number): string {
  if (text.length <= room) return text;
  // A cut between the two halves of an emoji would leave a lone surrogate, which no API takes.
  return `${cutWhole(text, Math.max(0, room - 1)).trimEnd()}…`;
}

/** The longest title a lane's question card shows. */
export const CARD_TITLE_MAX = 80;

/** The longest topic label a lane names for its question. */
export const QUESTION_TOPIC_MAX = 40;

/** A stored card body is cut here, ending in `CARD_BODY_CUT_NOTE`. */
export const CARD_BODY_MAX = 1200;
export const CARD_BODY_CUT_NOTE = '… more on the task';

/** "<topic>: <first sentence of text>", cut to `CARD_TITLE_MAX` characters. */
export function cardTitleFor(topic: string, text: string): string {
  const flat = text.trim().replace(/\s+/g, ' ');
  const end = flat.search(/[.?!](?:\s|$)/);
  const sentence = end === -1 ? flat : flat.slice(0, end + 1);
  return clipText(`${topic}: ${sentence}`, CARD_TITLE_MAX);
}

/**
 * `body` cut to at most `CARD_BODY_MAX` characters, at a line or word boundary, ending in
 * `CARD_BODY_CUT_NOTE` when it was cut. `opening` is the text the body starts with that is never cut: one
 * longer than the ceiling stays whole, and only what follows it goes.
 */
export function capCardBody(body: string, opening = ''): string {
  if (body.length <= CARD_BODY_MAX || body === opening) return body;
  const room = CARD_BODY_MAX - CARD_BODY_CUT_NOTE.length;
  if (opening.length >= room) return `${opening}\n${CARD_BODY_CUT_NOTE}`;
  const head = body.slice(0, room);
  const boundary = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '));
  return `${(boundary > room / 2 ? head.slice(0, boundary) : head).trimEnd()}${CARD_BODY_CUT_NOTE}`;
}

/** Recording an answer as a decision at a target; an area scope names its area, any other scope none. */
export const DecisionRecording = z
  .object({ scope: z.enum(KnowledgeScope), area: AreaName.nullable() })
  .refine((r) => (r.scope === KnowledgeScope.Area) === (r.area !== null), {
    error: 'area is required for scope "area" and only allowed there',
    path: ['area'],
  });
export type DecisionRecording = z.infer<typeof DecisionRecording>;

export const InboxAnswer = z.object({
  choice: z.string().min(1),
  note: z.string().max(4000).optional(),
  /**
   * Omitted: a product, design or engineering question is recorded as a project decision (spec §7).
   * Null: not recorded. A recording: recorded at that target, whatever the question's category.
   */
  record: DecisionRecording.nullable().optional(),
  /** The items a choice applies to, where a card lets the builder pick some: a hook card's hashes. */
  picks: z.array(z.string().min(1).max(128)).max(50).optional(),
});
export type InboxAnswer = z.infer<typeof InboxAnswer>;

/** Who gave an answer: the builder, a stakeholder in Slack, a coordinating agent, or one of 10db's rules. */
export const Answerer = {
  Builder: 'builder',
  Stakeholder: 'stakeholder',
  Agent: 'agent',
  Rule: 'rule',
} as const;
export type Answerer = (typeof Answerer)[keyof typeof Answerer];

/**
 * The header a client sends to say who is acting. The builder's own app sends `builder`; the 10db-task
 * skill sends `agent`. A call is the builder's only when it sends `builder`, comes from the builder's own
 * app or paired device, and is not the skill's; any other call is an agent's. A stakeholder or a rule
 * can't be claimed over the API: the daemon records those itself.
 */
export const ANSWERER_HEADER = 'x-10db-answerer';

/**
 * An answer as stored. The extra keys are written by the daemon only; `InboxAnswer`, the HTTP body,
 * drops them, so a client cannot answer as someone else.
 */
export const RecordedAnswer = InboxAnswer.extend({
  /** Longer than a sent note may be: an agent's is stored under its mark, each line quoted (`fromAgent`). */
  note: z.string().max(20000).optional(),
  /**
   * Who answered. Absent only on an answer stored before this was recorded; every answer written now
   * names one.
   */
  answerer: z.enum(Answerer).optional(),
  /** Set on an agent's answer the builder delegated to it (Settings › Lane Permissions): it counts as theirs. */
  onBehalfOf: z.literal(Answerer.Builder).optional(),
  answeredBy: z.string().optional(),
  /** Where it was given; `chat` is the builder's, given by a chat's agent they told to. */
  via: z.enum(['inbox', 'slack', 'chat']).optional(),
  /** The answerer's own words, when they chose none of the options. */
  words: z.string().max(20000).optional(),
  /** Others in the conversation, by name. */
  with: z.array(z.string()).optional(),
  /** What was said in the conversation that settled it, one entry per message, for the lane's resume. */
  conversation: z
    .array(z.object({ name: z.string().max(200), text: z.string().max(4000) }))
    .max(100)
    .optional(),
});
export type RecordedAnswer = z.infer<typeof RecordedAnswer>;

/**
 * Whether an answer stands as the builder's: their own, one an agent gave on their behalf, or one stored before
 * answers named who gave them, when only the builder could answer.
 */
export function isBuildersAnswer(answer: Pick<RecordedAnswer, 'answerer' | 'onBehalfOf'>): boolean {
  if (answer.answerer === undefined || answer.answerer === Answerer.Builder) return true;
  return answer.answerer === Answerer.Agent && answer.onBehalfOf === Answerer.Builder;
}

/**
 * Who gave an agent's answer, as a session is told; null for anyone else's. An agent is never called the builder,
 * not even when the builder let it answer for them.
 */
export function agentAnswererOf(
  answer: Pick<RecordedAnswer, 'answerer' | 'onBehalfOf'>,
): string | null {
  if (answer.answerer !== Answerer.Agent) return null;
  return isBuildersAnswer(answer)
    ? "An agent (on the builder's behalf)"
    : 'An agent (not the builder)';
}

/** `POST /workstreams/:id/retry`: the builder's note, for the session a retry sends the work to. */
export const RetryInput = z.object({ note: z.string().max(4000).optional() });
export type RetryInput = z.infer<typeof RetryInput>;

/**
 * `POST /tasks/:id/start`: `fresh` starts a task whose latest run failed in an open batch over from
 * the base branch; without it the run continues in that batch, as the failure card's Retry does.
 */
export const StartTaskInput = z.object({ fresh: z.boolean().optional() });
export type StartTaskInput = z.infer<typeof StartTaskInput>;

/**
 * `POST /tasks/:id/close` and `POST /tasks/:id/remove`: with `releaseDependents` the open tasks that
 * wait on the task are released instead of refusing it; nothing is released without the flag. On
 * remove, `discardSavedWork` first discards the saved work the task holds, once a read shows the
 * remove would otherwise go through.
 */
export const ReleaseDependentsInput = z.object({
  releaseDependents: z.boolean().optional(),
  discardSavedWork: z.boolean().optional(),
});
export type ReleaseDependentsInput = z.infer<typeof ReleaseDependentsInput>;

/** `POST /tasks/:id/done`: the merged pull request that did the task outside its own runs. */
export const TaskDoneInput = z.strictObject({ prUrl: z.url({ protocol: /^https$/ }) });
export type TaskDoneInput = z.infer<typeof TaskDoneInput>;

/** A task whose wait on a closed or removed task ended. */
export const ReleasedTaskDto = z.object({ id: TaskId, title: z.string() });
export type ReleasedTaskDto = z.infer<typeof ReleasedTaskDto>;

/** The answer to a close or remove: the task, and the tasks released from waiting on it. */
export const ClosedTaskDto = TaskDto.extend({ released: z.array(ReleasedTaskDto) });
export type ClosedTaskDto = z.infer<typeof ClosedTaskDto>;

/** The two answers to a check card: the work is right, or it goes back with a note. */
export const CheckChoice = {
  Approve: 'approve',
  SendBack: 'send_back',
} as const;
export type CheckChoice = (typeof CheckChoice)[keyof typeof CheckChoice];

/** The two answers to a plan card: build to it, or send it back to be planned again with a note. */
export const PlanChoice = {
  Approve: 'approve',
  SendBack: 'send_back',
} as const;
export type PlanChoice = (typeof PlanChoice)[keyof typeof PlanChoice];

/**
 * The choice every lane question card offers beside the lane's own: answering it stops the run and
 * parks the task in the project's Icebox column, with the question and the answer on its drawer. The
 * daemon adds it to every question, whatever options the lane wrote.
 */
export const PARK_TASK_CHOICE = 'Park the task';

export const PARK_TASK_OPTION: InboxOption = {
  label: PARK_TASK_CHOICE,
  description:
    'Stops this run and parks the task in the Icebox, with this question and your answer on its drawer. No review follows; start it again when you can answer.',
};

/** Whether `choice` is the park choice, however the card's text was cased or spaced. */
export function isParkChoice(choice: string): boolean {
  return choice.trim().replace(/\s+/g, ' ').toLowerCase() === PARK_TASK_CHOICE.toLowerCase();
}

/** The options with the park choice last, unless the lane already wrote it. */
export function withParkOption(options: readonly InboxOption[]): InboxOption[] {
  return options.some((o) => isParkChoice(o.label)) ? [...options] : [...options, PARK_TASK_OPTION];
}

const MANY_TASKS_PARK_PREFIX = 'Stops these ';

/**
 * The options with the park option worded for the tasks it parks. A card several lanes raised parks
 * every one of them, so with more than one task the option names them before the builder answers.
 * With one (or none) the option has its plain wording again, when this function had reworded it. A
 * park option the lane wrote is reworded for several tasks too, since the builder needs the names.
 */
export function withParkedTasks(
  options: readonly InboxOption[],
  taskTitles: readonly string[],
): InboxOption[] {
  if (taskTitles.length < 2) {
    return options.map((o) =>
      isParkChoice(o.label) && o.description.startsWith(MANY_TASKS_PARK_PREFIX)
        ? { ...o, description: PARK_TASK_OPTION.description }
        : o,
    );
  }
  const description = `${MANY_TASKS_PARK_PREFIX}${String(taskTitles.length)} runs and parks their tasks in the Icebox: ${taskTitles
    .map((t) => `“${t}”`)
    .join(
      ', ',
    )}. This question and your answer go on each drawer. No review follows; start them again when you can answer.`;
  return options.map((o) => (isParkChoice(o.label) ? { ...o, description } : o));
}

/** The key of the notice a parked run keeps for its task's drawer: the question and the builder's answer. */
export const PARKED_NOTICE_KEY = 'parked-answer';

/**
 * The key of the notice a failed run keeps once its batch shipped without it (Ship without it): its
 * task's drawer says the run was left out of the pull request. Like a parked run's, it records what
 * the builder chose, not a wait, so a daemon start keeps it.
 */
export const LEFT_OUT_NOTICE_KEY = 'left-out';

/**
 * The key of the notice a retried run keeps while its commits stay reverted on the batch's branch
 * (Retry after Ship without it). The pull request lists the run's task as done only when it
 * committed again after the revert.
 */
export const REVERTED_NOTICE_KEY = 'reverted-work';

/** The start of the line on which these notices, and a retried run's note, name the revert commit. */
export const REVERT_COMMIT_LINE = 'Revert commit: ';

/** The full id of the revert commit a text names on its revert line; null when it names none. */
export function revertCommitIn(text: string): string | null {
  const line = text.split('\n').find((l) => l.startsWith(REVERT_COMMIT_LINE));
  const sha = line?.slice(REVERT_COMMIT_LINE.length).trim() ?? '';
  return /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
}

/**
 * The revert commit a run's latest builder note told its session about, read from the run's evidence
 * oldest first. Null when none did, or when a `no_revert` record came after: a Retry wrote that because
 * the revert had left the branch. The notice shares one slot with the run's waits, so a wait can
 * replace it; the notes are what lasts.
 */
export function lastRevertTold(
  evidence: readonly { readonly kind: string; readonly summary: string }[],
): string | null {
  let found: string | null = null;
  for (const row of evidence) {
    if (row.kind === EvidenceKind.NoRevert) found = null;
    else if (row.kind === EvidenceKind.Builder) found = revertCommitIn(row.summary) ?? found;
  }
  return found;
}

/**
 * The key of the batch notice that records 10db repaired a broken install by itself. It is history,
 * not a wait: a task's drawer keeps showing it after its run fails or its batch ends.
 */
export const INSTALL_REPAIRED_NOTICE_KEY = 'install-repaired';

/**
 * The key of the batch notice that lists the migrations a merge of the base renumbered. Every later
 * step of the batch is briefed from it, because docs that name those migrations are the lane's to fix.
 */
export const MIGRATIONS_RENUMBERED_NOTICE_KEY = 'migrations-renumbered';

/**
 * The key of the batch notice that lists the migrations a merge of the base lost and 10db could not
 * re-create. It stands until the branch's journal holds them: no gate passes meanwhile, and every
 * later step of the batch is briefed from it, because re-creating them falls to the lane.
 */
export const MIGRATIONS_UNCARRIED_NOTICE_KEY = 'migrations-uncarried';

export const InboxTarget = z.object({
  workstreamId: WorkstreamId,
  sessionId: SessionId.nullable(),
});
export type InboxTarget = z.infer<typeof InboxTarget>;

/**
 * The work a card is about, read by the daemon with the list: the task (or, for a card about a batch with no
 * task, the batch's title), and how many more tasks the card names. Null when the work is gone or unknown.
 */
export const InboxWork = z.object({
  taskId: TaskId.nullable(),
  title: z.string(),
  more: z.int().min(0),
});
export type InboxWork = z.infer<typeof InboxWork>;

export const InboxItemDto = z
  .object({
    id: InboxItemId,
    projectId: ProjectId,
    kind: z.enum(InboxKind),
    state: z.enum(InboxState),
    title: z.string(),
    body: z.string(),
    options: z.array(InboxOption),
    recommendation: z.string().nullable(),
    category: z.enum(QuestionCategory),
    urgency: z.enum(Urgency),
    assignee: z.string(),
    /** Every handle the card is routed to, in routing order. */
    assignees: z.array(z.string()).default([]),
    routedBy: z.enum(RoutedBy).default(RoutedBy.Rule),
    /** What triage suggested below the floor, for the builder to confirm. */
    routeSuggestion: z
      .object({ personIds: z.array(PersonId), confidence: z.number() })
      .nullable()
      .default(null),
    /**
     * Handles of people this question was meant for who are not on Slack: the card stays the builder's, and
     * Copy for <name> offers them the message. Empty once the card is routed to Slack people or answered.
     */
    copyFor: z.array(z.string()).default([]),
    send: StakeholderSendDto.nullable().default(null),
    detail: z.record(z.string(), z.json()).nullable(),
    answer: RecordedAnswer.nullable(),
    targets: z.array(InboxTarget),
    /** What the card is about, so a row and a card's source line draw it with no read of their own. */
    work: InboxWork.nullable().default(null),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  // A card stored before routing named one assignee; its list is that one.
  .overwrite((card) =>
    card.assignees.length === 0 ? { ...card, assignees: [card.assignee] } : card,
  );
export type InboxItemDto = z.infer<typeof InboxItemDto>;

export const PermissionRuleDto = z.object({
  id: PermissionRuleId,
  projectId: ProjectId,
  workstreamId: WorkstreamId.nullable(),
  toolName: z.string(),
  pattern: z.string().nullable(),
  sourceInboxId: InboxItemId.nullable(),
  /** The project file whose scan allowed the host (such as `Cargo.lock`); null for any other source. */
  foundIn: z.string().nullable(),
  /** What made a rule 10db wrote on its own (`setup`); null for a card's or the builder's. */
  source: z.string().nullable(),
  createdAt: Timestamp,
});
export type PermissionRuleDto = z.infer<typeof PermissionRuleDto>;

/**
 * Where an allowed host came from: a project file's scan, an Inbox card's Allow, the builder typing it, or a
 * proved app setup that used it and whose Commit kept it.
 */
export const NetworkHostSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('file'), file: z.string() }),
  z.object({ kind: z.literal('setup') }),
  z.object({ kind: z.literal('card') }),
  z.object({ kind: z.literal('builder') }),
]);
export type NetworkHostSource = z.infer<typeof NetworkHostSource>;

/** A host the builder allows a project's sessions and checks to reach: its project-wide network rule. */
export const NetworkHostDto = z.object({
  host: z.string(),
  source: NetworkHostSource,
  createdAt: Timestamp,
});
export type NetworkHostDto = z.infer<typeof NetworkHostDto>;

/** A host a project's package files name, and the file that names it (its path from the project root). */
export const FoundHostDto = z.object({ host: z.string(), file: z.string() });
export type FoundHostDto = z.infer<typeof FoundHostDto>;

/** What the builder types to allow a host; the daemon judges it and answers a refusal in words. */
export const NetworkHostInput = z.object({ host: z.string() });
export type NetworkHostInput = z.infer<typeof NetworkHostInput>;

const EvidenceBase = {
  id: EvidenceId,
  workstreamId: WorkstreamId,
  summary: z.string(),
  logPath: z.string().nullable(),
  commitShas: z.array(z.string()),
  createdAt: Timestamp,
};

/**
 * What a check left behind: a gate's or agent's command and exit code, the builder's note, 10db's
 * record that no revert of the run stands, or a picture a lane's browser took (`screenId`).
 */
export const EvidenceDto = z.discriminatedUnion('kind', [
  z.object({
    ...EvidenceBase,
    kind: z.literal(EvidenceKind.Gate),
    /** Null on a row recorded before checks kept their detail. */
    detail: GateCheckDetail.nullable(),
    command: z.string(),
    exitCode: z.int(),
  }),
  z.object({
    ...EvidenceBase,
    kind: z.literal(EvidenceKind.Agent),
    detail: z.null(),
    command: z.string(),
    exitCode: z.int(),
  }),
  z.object({
    ...EvidenceBase,
    kind: z.literal(EvidenceKind.Builder),
    detail: z.null(),
    command: z.null(),
    exitCode: z.null(),
  }),
  z.object({
    ...EvidenceBase,
    kind: z.literal(EvidenceKind.NoRevert),
    detail: z.null(),
    command: z.null(),
    exitCode: z.null(),
  }),
  z.object({
    ...EvidenceBase,
    kind: z.literal(EvidenceKind.Browser),
    detail: z.null(),
    command: z.null(),
    exitCode: z.null(),
    screenId: TaskScreenId,
  }),
  z.object({
    ...EvidenceBase,
    kind: z.literal(EvidenceKind.Acceptance),
    /** The acceptance check's reading of each criterion. */
    detail: AcceptanceDetail.nullable(),
    command: z.null(),
    exitCode: z.null(),
  }),
  z.object({
    ...EvidenceBase,
    kind: z.literal(EvidenceKind.Watchpoint),
    /** The watchpoints the run's change hit, with their hunks. A detail that does not parse reads as unreadable. */
    detail: StoredWatchpointDetail,
    command: z.null(),
    exitCode: z.null(),
  }),
  z.object({
    ...EvidenceBase,
    kind: z.literal(EvidenceKind.EvalCoverage),
    /** The suites the run's change touched. A detail that does not parse reads as unreadable. */
    detail: StoredEvalCoverageDetail,
    command: z.null(),
    exitCode: z.null(),
  }),
  z.object({
    ...EvidenceBase,
    kind: z.literal(EvidenceKind.Landing),
    detail: LandingDetail,
    command: z.null(),
    exitCode: z.null(),
  }),
]);
export type EvidenceDto = z.infer<typeof EvidenceDto>;
