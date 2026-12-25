import { z } from 'zod';
import { AccountKind } from './accounts';
import { PathPattern } from './entities';
import { AccountId, EvalLiveRunId, EvalSweepId, ProjectId, TaskId } from './ids';
import {
  isSandboxManagedEnvName,
  isSandboxRuntimeEnvName,
  SANDBOX_INHERITED_ENV_NAMES,
  SANDBOX_INHERITED_ENV_PREFIXES,
  SECRET_LOOKING_ENV_NAME,
} from './sandbox-env-names';

/** A result file format 10db reads. 10db defines no eval format of its own; each is a project's. */
export const EvalResultFormat = {
  /** ampsio's `evals/reports/<task>/<UTC timestamp>.json`: gates per model slot, billed cost. */
  GateReport: 'gate_report',
  /** 10db's own lane-pipeline eval: `apps/daemon/evals/lane-pipeline/baselines/<rigor>.json`. */
  LanePipeline: 'lane_pipeline',
} as const;
export type EvalResultFormat = (typeof EvalResultFormat)[keyof typeof EvalResultFormat];

/** A suite's key: a report's own task name, or a manifest's key. */
export const EvalSuiteKey = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/, 'a suite key is letters, digits and . _ : / -')
  // `/evals/sweeps/:sweepId` is a route of its own, so a suite may not take the segment.
  .refine((key) => key !== 'sweeps', 'sweeps is a route name, not a suite key');
export type EvalSuiteKey = z.infer<typeof EvalSuiteKey>;

/** A tracked path of the repository, as a manifest names it. */
const RepoPath = z.string().min(1).max(300);

/** One named assertion's rate against its bar in one run, for one model. */
export const EvalGateDto = z.object({
  name: z.string(),
  rate: z.number().min(0).max(1),
  /** The rate it must reach; null when the format states none. */
  minimum: z.number().min(0).max(1).nullable(),
  passed: z.boolean(),
});
export type EvalGateDto = z.infer<typeof EvalGateDto>;

/** One model's result in one run. */
export const EvalModelResultDto = z.object({
  /** The model as the run asked for it (a slug or preset). */
  model: z.string(),
  /** The project's own name for the binding (`SMART@medium`), when it has one. */
  slot: z.string().nullable(),
  passed: z.boolean(),
  gates: z.array(EvalGateDto),
  /** What the run cost on this model, in dollars; null when the report says nothing, never 0 for unknown. */
  costUsd: z.number().min(0).nullable(),
  latencyP50Ms: z.number().min(0).nullable(),
  trials: z.int().min(0).nullable(),
  /**
   * Trials that got no answer, by the report's own kind (`provider_error`, `timeout`): availability, apart
   * from quality. They stay in every gate's denominator. Empty when every trial was answered or the format
   * doesn't say.
   */
  unanswered: z.record(z.string(), z.int().min(1)),
});
export type EvalModelResultDto = z.infer<typeof EvalModelResultDto>;

/** One committed result file: one run of a suite. */
export const EvalRunSummaryDto = z.object({
  /** The result file, which identifies the run. */
  path: RepoPath,
  at: z.iso.datetime(),
  passed: z.boolean(),
  /** The run's whole cost; null when any model's is unknown. */
  costUsd: z.number().min(0).nullable(),
  models: z.array(z.string()),
  /** The dataset's fingerprint when the format records one: runs with different ones graded different evals. */
  fingerprint: z.string().nullable(),
});
export type EvalRunSummaryDto = z.infer<typeof EvalRunSummaryDto>;

/** One run in a suite's trend. */
export const EvalTrendPointDto = z.object({ passed: z.boolean(), evalChanged: z.boolean() });
export type EvalTrendPointDto = z.infer<typeof EvalTrendPointDto>;

/** What the list shows of a suite. */
export const EvalSuiteDto = z.object({
  key: EvalSuiteKey,
  label: z.string(),
  /** The bar in words, from the manifest. */
  bar: z.string().nullable(),
  /** The cases, goldens and gates that define it. */
  definitionPaths: z.array(RepoPath),
  /** Where its results are read from; null when no result file was found. */
  format: z.enum([EvalResultFormat.GateReport, EvalResultFormat.LanePipeline]).nullable(),
  runCount: z.int().min(0),
  latest: z
    .object({
      path: RepoPath,
      at: z.iso.datetime(),
      passed: z.boolean(),
      models: z.array(EvalModelResultDto),
    })
    .nullable(),
  /**
   * The last eight runs, oldest first: whether each passed, and whether it graded a different eval than the
   * run before it (its fingerprint changed), so a dot isn't compared with one that measured something else.
   */
  trend: z.array(EvalTrendPointDto).max(8),
  /**
   * When a definition file was committed well after the latest run, so that run no longer measures the
   * eval as written; null when it wasn't, or nothing names the definition.
   */
  definitionChangedAt: z.iso.datetime().nullable(),
});
export type EvalSuiteDto = z.infer<typeof EvalSuiteDto>;

/** A piece of LLM work no suite covers, as the manifest names it. */
export const EvalGap = z.object({
  label: z.string().min(1).max(200),
  /** Where the model call is, `path` or `path:line`. */
  where: z.string().min(1).max(300),
  /** Why it counts, in the repository's own words where it has them. */
  why: z.string().max(500),
});
export type EvalGap = z.infer<typeof EvalGap>;

/** How a gap was known: an assessment named it, or a call pattern found it at HEAD. */
export const EvalGapSource = { Assessed: 'assessed', Found: 'found' } as const;
export type EvalGapSource = (typeof EvalGapSource)[keyof typeof EvalGapSource];

/** A gap as the page shows it. */
export const EvalGapDto = z.object({
  label: z.string().min(1).max(200),
  where: z.string().min(1).max(300),
  why: z.string().max(500),
  source: z.enum([EvalGapSource.Assessed, EvalGapSource.Found]),
});
export type EvalGapDto = z.infer<typeof EvalGapDto>;

/** The most matches one read of a project's call sites keeps, across all its patterns. */
export const MAX_CALL_SITES = 2000;

/** How many sites one call pattern found at HEAD. */
export const EvalCallSiteCountDto = z.object({
  label: z.string(),
  /** Null when git refused the pattern. */
  count: z.int().min(0).nullable(),
  /** The count stopped at the cap, so there are more. */
  capped: z.boolean(),
});
export type EvalCallSiteCountDto = z.infer<typeof EvalCallSiteCountDto>;

/** What changed since the assessment's commit that the manifest doesn't account for. */
export const EvalDriftDto = z.object({
  /** The commit the assessment read. */
  since: z.string(),
  /** Eval files by name at HEAD, not at the assessed commit, that no suite links. */
  newEvalFiles: z.array(RepoPath),
  /** Call sites found at HEAD outside every suite that weren't at the assessed commit. */
  newGaps: z.array(EvalGapDto),
  /** Definition paths and covered globs the manifest names that HEAD no longer tracks. */
  missingPaths: z.array(z.string()),
});
export type EvalDriftDto = z.infer<typeof EvalDriftDto>;

/** Where 10db's own assessment of a project's evals stands. */
export const EvalAssessmentState = {
  Idle: 'idle',
  Assessing: 'assessing',
  /** The last one gave nothing usable; `reason` says why. */
  Failed: 'failed',
  /** 10db has no model it can ask for this project; `reason` says why. */
  Unavailable: 'unavailable',
} as const;
export type EvalAssessmentState = (typeof EvalAssessmentState)[keyof typeof EvalAssessmentState];

export const EvalAssessmentDto = z.object({
  state: z.enum([
    EvalAssessmentState.Idle,
    EvalAssessmentState.Assessing,
    EvalAssessmentState.Failed,
    EvalAssessmentState.Unavailable,
  ]),
  /** Why the last assessment gave nothing, in a sentence for the builder; null otherwise. */
  reason: z.string().nullable(),
});
export type EvalAssessmentDto = z.infer<typeof EvalAssessmentDto>;

/** What 10db has found of a project's evals at its checkout's HEAD. */
export const EvalsDto = z.object({
  /** The commit read; null for a repository with no commit. */
  commit: z.string().nullable(),
  /** When the project's evals were last assessed; null when only file names found them. */
  assessedAt: z.iso.datetime().nullable(),
  assessment: EvalAssessmentDto,
  suites: z.array(EvalSuiteDto),
  /** Eval files found by name that no suite links to yet. Empty once assessed. */
  unlinked: z.array(RepoPath),
  /**
   * LLM work with no eval: what the manifest names, then what its call patterns find at HEAD outside every
   * suite's covered paths. Null before an assessment, which is the only way to know.
   */
  gaps: z.array(EvalGapDto).nullable(),
  /** What each call pattern found at HEAD, so a pattern that is too broad shows. Empty before an assessment. */
  callSites: z.array(EvalCallSiteCountDto),
  /** Null when HEAD is the assessed commit, nothing has changed that the manifest misses, or there is no manifest. */
  drift: EvalDriftDto.nullable(),
});
export type EvalsDto = z.infer<typeof EvalsDto>;

/** A model's newest result in one suite. */
export const EvalModelSuiteDto = z.object({
  key: EvalSuiteKey,
  label: z.string(),
  path: RepoPath,
  at: z.iso.datetime(),
  passed: z.boolean(),
  /** The gates under their minimum, by name. */
  failedGates: z.array(z.string()),
  costUsd: z.number().min(0).nullable(),
  latencyP50Ms: z.number().min(0).nullable(),
  /**
   * The run graded an older eval than the suite's newest run (their fingerprints differ), so it can't be
   * compared with that run's models as if they took the same test.
   */
  olderEval: z.boolean(),
});
export type EvalModelSuiteDto = z.infer<typeof EvalModelSuiteDto>;

/** One model across every suite that graded it. */
export const EvalModelDto = z.object({
  model: z.string(),
  /** The project's names for it (`SMART@medium`), as its runs bound it. */
  slots: z.array(z.string()),
  passed: z.int().min(0),
  /** Its newest result per suite, failing first. */
  suites: z.array(EvalModelSuiteDto),
  /** One run of each suite it ran; null when any one's cost is unknown. */
  costUsd: z.number().min(0).nullable(),
  /** The median of its suites' p50 latency; null when none recorded one. */
  latencyP50Ms: z.number().min(0).nullable(),
});
export type EvalModelDto = z.infer<typeof EvalModelDto>;

/** Every model a project's results graded, the one that ran the most suites first. */
export const EvalModelsDto = z.object({ models: z.array(EvalModelDto) });
export type EvalModelsDto = z.infer<typeof EvalModelsDto>;

/** A case that both passed and failed across recent runs. */
export const EvalFlakyCaseDto = z.object({
  name: z.string(),
  failed: z.int().min(0),
  trials: z.int().min(1),
});
export type EvalFlakyCaseDto = z.infer<typeof EvalFlakyCaseDto>;

/** A suite's drawer: every run, one run whole, its flaky cases and what the manifest says of it. */
export const EvalSuiteDetailDto = z.object({
  suite: EvalSuiteDto,
  /** Newest first. */
  runs: z.array(EvalRunSummaryDto),
  run: z
    .object({
      path: RepoPath,
      at: z.iso.datetime(),
      passed: z.boolean(),
      /** The dataset's fingerprint, when the format records one. */
      fingerprint: z.string().nullable(),
      repeat: z.int().min(1).nullable(),
      models: z.array(EvalModelResultDto),
    })
    .nullable(),
  /** Across the last eight runs. */
  flaky: z.array(EvalFlakyCaseDto),
  coveredPaths: z.array(PathPattern),
  freeCommand: z.string().nullable(),
  liveCommand: z.string().nullable(),
});
export type EvalSuiteDetailDto = z.infer<typeof EvalSuiteDetailDto>;

/** The query of a suite's drawer: the run to show whole, the newest by default. */
export const EvalSuiteQuery = z.strictObject({ run: RepoPath.optional() });
export type EvalSuiteQuery = z.infer<typeof EvalSuiteQuery>;

/**
 * A host a non-Docker live run may reach: a domain or a `*.` wildcard with at least two labels, so no
 * wildcard covers a bare TLD. Stricter than the daemon's `isSandboxDomain` (`apps/daemon/src/sandbox/profile.ts`),
 * which allows `*.com`; contracts can't import the daemon, so the rule is written again here.
 */
export const EvalHost = z
  .string()
  .max(253)
  .regex(/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/);

/** An env file a Docker suite's compose reads: a `.env*` file in the checkout, never absolute or above it. */
export const EvalEnvFile = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (p) => /(^|\/)\.env[^/]*$/.test(p) && !p.startsWith('/') && !p.split('/').includes('..'),
    'a .env file inside the checkout',
  );

/** Env names the shell, make or a tool reads as configuration, so a model list must never be set under one. */
const RESERVED_ENV_NAMES = new Set([
  'PATH',
  'HOME',
  'SHELL',
  'IFS',
  'ENV',
  'BASH_ENV',
  'PS4',
  'TMPDIR',
  'MAKEFLAGS',
  'MFLAGS',
  'GNUMAKEFLAGS',
  'MAKEFILES',
]);
const RESERVED_ENV_PREFIXES = [
  'GIT_',
  'DOCKER_',
  'COMPOSE_',
  'LD_',
  'DYLD_',
  'NODE_',
  'npm_',
  'PYTHON',
] as const;

/**
 * Whether a variable name is one the shell, a tool or the sandbox itself sets or reads, so a suite's model env
 * may not use it.
 */
export function isReservedEnvName(name: string): boolean {
  return (
    RESERVED_ENV_NAMES.has(name) ||
    RESERVED_ENV_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
    isSandboxManagedEnvName(name)
  );
}

/** A model id as a provider spells it: no space, quote, `$`, `;` or `,`, so it is safe on a command line. */
export const EvalModelId = z
  .string()
  .min(1)
  .max(100)
  .regex(/^@?[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._:-]*)?$/i);
export type EvalModelId = z.infer<typeof EvalModelId>;

/** The env var a suite's command reads its models from. */
export const EvalModelEnvName = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]{0,63}$/)
  .refine((n) => !isReservedEnvName(n), 'a name the shell or a tool reads');

/** A project's own name for a model (ampsio's slot, orgtools' choice) and the model it is. */
export const EvalModelChoice = z.strictObject({
  name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
  model: EvalModelId,
});
export type EvalModelChoice = z.infer<typeof EvalModelChoice>;

/**
 * How a suite's command takes models: the env var it reads and the ids it accepts. `'openrouter'` passes ids as
 * given; `choices` passes only the listed names.
 */
export const EvalLiveModels = z.strictObject({
  env: EvalModelEnvName,
  ids: z.union([
    z.literal('openrouter'),
    z.strictObject({ choices: z.array(EvalModelChoice).min(1).max(50) }),
  ]),
});
export type EvalLiveModels = z.infer<typeof EvalLiveModels>;

/** The provider a suite's key pays: the account kinds that can bill it are the daemon's to say. */
export const EvalKeyProvider = {
  OpenRouter: 'openrouter',
  Anthropic: 'anthropic',
  OpenAi: 'openai',
} as const;
export type EvalKeyProvider = (typeof EvalKeyProvider)[keyof typeof EvalKeyProvider];

/**
 * Whether a name can carry a suite's provider key: shaped like an env name, reads like a secret, and is none the
 * shell, a tool or the sandbox sets or reads itself.
 */
export function isEvalKeyEnvName(name: string): boolean {
  return (
    /^[A-Z][A-Z0-9_]{0,63}$/.test(name) &&
    SECRET_LOOKING_ENV_NAME.test(name) &&
    !RESERVED_ENV_NAMES.has(name) &&
    !RESERVED_ENV_PREFIXES.some((prefix) => name.startsWith(prefix)) &&
    !SANDBOX_INHERITED_ENV_NAMES.has(name) &&
    !SANDBOX_INHERITED_ENV_PREFIXES.some((prefix) => name.startsWith(prefix)) &&
    !name.startsWith('TENDB_') &&
    !isSandboxRuntimeEnvName(name)
  );
}

/** The env var a suite's command reads its provider key from, such as `OPENROUTER_API_KEY`. */
export const EvalKeyEnvName = z
  .string()
  .refine(isEvalKeyEnvName, 'a secret-looking name the shell, a tool and the sandbox leave alone');

/**
 * The key a suite's command spends. 10db hands the billed account's key to the command under `env`; with
 * `envFile`, the command reads the key from that file itself, so 10db bills that file's key and offers no account.
 */
export const EvalLiveKey = z.strictObject({
  env: EvalKeyEnvName,
  provider: z.enum(EvalKeyProvider),
  envFile: EvalEnvFile.optional(),
});
export type EvalLiveKey = z.infer<typeof EvalLiveKey>;

/**
 * What the live arm of a suite needs from the sandbox. A Docker suite reaches containers through the
 * socket and opens no host; its env files are readable, never writable. A suite without `live` has no Run.
 */
export const EvalLiveRun = z
  .strictObject({
    docker: z.boolean().default(false),
    hosts: z.array(EvalHost).max(10).default([]),
    envFiles: z.array(EvalEnvFile).max(5).default([]),
    loopback: z.boolean().default(false),
    /** Ends the work inside the container when the run is stopped or times out. */
    stopCommand: z.string().min(1).max(300).optional(),
    timeoutMinutes: z.number().int().min(1).max(240).default(60),
    /** Where the suite's command reads the models to try; none means it takes no model. */
    models: EvalLiveModels.optional(),
    /** The provider key the command spends; one account pays for a run, so at most one. */
    keys: z.array(EvalLiveKey).max(1).default([]),
  })
  .refine((l) => !l.docker || l.hosts.length === 0, 'a Docker suite opens no hosts')
  .refine((l) => l.docker || l.envFiles.length === 0, 'only a Docker suite reads env files')
  .refine(
    (l) => l.keys.every((k) => k.envFile === undefined || l.envFiles.includes(k.envFile)),
    "a key's env file is one of the suite's env files",
  );
export type EvalLiveRun = z.infer<typeof EvalLiveRun>;

/** One suite as an assessment records it. */
export const EvalManifestSuite = z.strictObject({
  key: EvalSuiteKey,
  label: z.string().min(1).max(200).optional(),
  bar: z.string().min(1).max(1000).optional(),
  definitionPaths: z.array(RepoPath).max(50).default([]),
  coveredPaths: z.array(PathPattern).max(50).default([]),
  /** The free arm that runs in the project's own gate, such as a replay. */
  freeCommand: z.string().min(1).max(300).optional(),
  /** The paid arm. 10db shows it and never runs it. */
  liveCommand: z.string().min(1).max(300).optional(),
  /** What the live arm needs, so the builder can run it from 10db; none means no Run. */
  live: EvalLiveRun.optional(),
});
export type EvalManifestSuite = z.infer<typeof EvalManifestSuite>;

/** Regex syntax git's extended regex (`git grep -E`) reads differently or not at all: `\\d`, `\\b`, `(?…)`, `*?`. */
const NOT_EXTENDED_REGEX = /\\[A-Za-z0-9]|\(\?|[*+?}]\?/u;

/** A regex the manifest records, read by `git grep -E` and checked here as a pattern both git and JS parse alike. */
export const EvalCallRegex = z
  .string()
  .min(1)
  .max(300)
  .refine((r) => {
    try {
      new RegExp(r);
      return true;
    } catch {
      return false;
    }
  }, 'is not a regex')
  .refine(
    (r) => !NOT_EXTENDED_REGEX.test(r),
    'uses syntax git grep -E does not read (\\d, \\b, (?..), lazy quantifiers): use [0-9], [[:space:]] and plain groups',
  );

/** A glob a call pattern searches, as git's `:(glob)` pathspec reads it: no `{a,b}`. */
const CallGlob = PathPattern.refine(
  (g) => !g.includes('{'),
  'git pathspecs have no {a,b}: list each glob',
);

/**
 * How the project marks a unit of LLM work (a decorator, a registry call, an SDK call), so 10db finds each
 * one at every HEAD with `git grep` and a new one with no eval shows the commit it lands.
 */
export const EvalCallPattern = z.strictObject({
  label: z.string().min(1).max(100),
  regex: EvalCallRegex,
  /** The files searched; every tracked file when none is named. */
  globs: z.array(CallGlob).min(1).max(10).default(['**']),
});
export type EvalCallPattern = z.infer<typeof EvalCallPattern>;

/**
 * What an agent's assessment of a project's evals records, a project setting beside its hazards and
 * never a file in the repository. It names what no file name says: which code a suite covers, its bar and
 * commands, and the LLM work with no eval.
 */
export const EvalManifest = z
  .strictObject({
    suites: z.array(EvalManifestSuite).max(500),
    gaps: z.array(EvalGap).max(200),
    callPatterns: z.array(EvalCallPattern).max(20).default([]),
  })
  .superRefine((m, ctx) => {
    const seen = new Set<string>();
    for (const [index, suite] of m.suites.entries()) {
      if (seen.has(suite.key)) {
        ctx.addIssue({
          code: 'custom',
          message: `the suite key ${suite.key} is named twice`,
          path: ['suites', index, 'key'],
        });
      }
      seen.add(suite.key);
      if (suite.live && suite.liveCommand === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: `the suite ${suite.key} has live settings and no liveCommand`,
          path: ['suites', index, 'live'],
        });
      }
    }
    const labels = new Set<string>();
    for (const [index, pattern] of m.callPatterns.entries()) {
      if (labels.has(pattern.label)) {
        ctx.addIssue({
          code: 'custom',
          message: `the call pattern ${pattern.label} is named twice`,
          path: ['callPatterns', index, 'label'],
        });
      }
      labels.add(pattern.label);
    }
  })
  .refine((m) => m.suites.reduce((n, s) => n + s.coveredPaths.length, 0) <= 200, {
    error: 'a manifest covers at most 200 globs in all',
  });
export type EvalManifest = z.infer<typeof EvalManifest>;

/** Who recorded a manifest. A stored manifest with no source was an agent's. */
export const EvalManifestSource = { Agent: 'agent', Auto: 'auto' } as const;
export type EvalManifestSource = (typeof EvalManifestSource)[keyof typeof EvalManifestSource];

/** The manifest as stored: what was recorded, the commit it read, and when. */
export const StoredEvalManifest = z.object({
  manifest: EvalManifest,
  /** Who recorded it: a builder's agent, or 10db's own assessment, which only an agent's later one replaces. */
  source: z
    .enum([EvalManifestSource.Agent, EvalManifestSource.Auto])
    .default(EvalManifestSource.Agent),
  commit: z.string().nullable(),
  assessedAt: z.iso.datetime(),
});
export type StoredEvalManifest = z.infer<typeof StoredEvalManifest>;

/** What recording a manifest did: each path it names that isn't tracked is refused before it is kept. */
export const EvalManifestResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), evals: EvalsDto }),
  z.object({ ok: z.literal(false), untracked: z.array(z.string()), message: z.string() }),
]);
export type EvalManifestResult = z.infer<typeof EvalManifestResult>;

/** Where a request for an eval came from, so the task says why it exists. */
export const NewEvalOrigin = {
  /** The Evals page's header button. */
  Page: 'page',
  /** A row of the No Eval tab. */
  Gap: 'gap',
  /** A goal's proposed eval in a Shape plan. */
  PlanEval: 'plan_eval',
  /** One of the evals 10db suggested, which the builder picked. */
  Suggestion: 'suggestion',
  /** A suite's drawer: Let 10db Pick Models, which has its live command read its models from an env var. */
  PickModels: 'pick_models',
} as const;
export type NewEvalOrigin = (typeof NewEvalOrigin)[keyof typeof NewEvalOrigin];

/** The path a gap's `where` names, without its `:line` or `:line:column`. */
export const evalGapPath = (where: string): string => where.replace(/:\d+(?::\d+)?$/u, '');

/** Text with no control character but a newline or tab, which would otherwise read as structure in a brief. */
const NO_CONTROLS = /^[^\p{Cc}]*$/u;
const plainText = (s: string): boolean => NO_CONTROLS.test(s.replaceAll(/[\n\t]/gu, ' '));

const RationaleText = z
  .string()
  .trim()
  .max(4000)
  .refine(plainText, 'no control characters other than newlines and tabs');

/** A path the brief names in backticks: one line, and no backtick to end the span early. */
export const BriefPath = RepoPath.refine(
  (p) => !/[\p{Cc}`]/u.test(p),
  'no control characters or backticks',
);

/** The most examples the wizard files; more are added by the agent that writes the eval. */
export const MAX_NEW_EVAL_CASES = 30;

/** Which way a result is judged, in the builder's words. */
export const EvalCheckKind = { Rule: 'rule', Judge: 'judge', Review: 'review' } as const;
export type EvalCheckKind = (typeof EvalCheckKind)[keyof typeof EvalCheckKind];

/** How often a model must pass for the eval to count it as good. */
export const EvalBarChoice = {
  EveryTime: 'every_time',
  NineInTen: 'nine_in_ten',
  SevenInTen: 'seven_in_ten',
} as const;
export type EvalBarChoice = (typeof EvalBarChoice)[keyof typeof EvalBarChoice];

/** What to do when several models clear the bar. */
export const EvalPick = { Cheapest: 'cheapest_passing', Best: 'best_score' } as const;
export type EvalPick = (typeof EvalPick)[keyof typeof EvalPick];

export const EvalCaseVerdict = { Good: 'good', Bad: 'bad' } as const;
export type EvalCaseVerdict = (typeof EvalCaseVerdict)[keyof typeof EvalCaseVerdict];

/**
 * One example: what goes in and what a good answer does. It may carry an answer the model really gave, which the
 * builder, never a model, marks good or bad: those are what an AI judge is checked against.
 */
export const EvalCaseInput = z
  .strictObject({
    input: RationaleText.min(1).max(1000),
    expected: RationaleText.min(1).max(600),
    /** A real answer to this input; empty when the builder has none. */
    answer: RationaleText.max(2000).default(''),
    /** The builder's mark of `answer`. */
    verdict: z.enum(EvalCaseVerdict).nullable().default(null),
  })
  .refine(
    (c) => (c.answer === '') === (c.verdict === null),
    'a real answer and its mark come together',
  );
export type EvalCaseInput = z.output<typeof EvalCaseInput>;

/** A model id as the model list gives it: one line, no backtick. */
const ModelIdText = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((m) => !/[\p{Cc}`]/u.test(m), 'no control characters or backticks');

/**
 * What the New Eval form sends: the rationale an eval is written from, which becomes the brief of a task
 * that drafts it. Only the behavior is required; each other section reads "not stated" when empty.
 */
export const NewEvalRequest = z.strictObject({
  /** The behavior the eval pins, as the task's title names it. */
  behavior: z
    .string()
    .trim()
    .min(1)
    .max(150)
    .refine((b) => !/\p{Cc}/u.test(b), 'no control characters such as newlines or tabs'),
  decision: RationaleText.default(''),
  evidence: RationaleText.default(''),
  oracle: RationaleText.default(''),
  /** The cases to cover and the bar a model must reach. */
  coverageAndBar: RationaleText.default(''),
  models: RationaleText.default(''),
  execution: RationaleText.default(''),
  /** What a good result looks like, in the builder's words; the wizard's first step. */
  goal: RationaleText.default(''),
  /** The builder's examples: an input, what a good answer does, and a marked real answer where there is one. */
  cases: z.array(EvalCaseInput).max(MAX_NEW_EVAL_CASES).default([]),
  /** How a result is checked; null when the builder left it to the agent. */
  check: z.enum(EvalCheckKind).nullable().default(null),
  /** The one-line rule a check follows, when the builder or a suggestion gave one. */
  checkRule: RationaleText.max(400).default(''),
  /** How often a model must pass; null when not chosen. */
  bar: z.enum(EvalBarChoice).nullable().default(null),
  /** Model ids to compare, each as the project's models list them. */
  modelIds: z.array(ModelIdText).max(12).default([]),
  /** The most one run may cost, in dollars; null for no cap. */
  costCapUsd: z.number().min(0).max(10_000).nullable().default(null),
  /** What to do when several models pass; null when not chosen. */
  pick: z.enum(EvalPick).nullable().default(null),
  /** Tracked paths the behavior lives in; the lane reads them, and they pick the task's areas. */
  where: z.array(BriefPath).max(20).default([]),
  /** The suite Let 10db Pick Models asks for, so a second click finds the task the first one filed. */
  suiteKey: EvalSuiteKey.optional(),
  origin: z.enum(NewEvalOrigin).default('page'),
});
export type NewEvalBody = z.output<typeof NewEvalRequest>;

/** What a suggestion is shown beside: the behavior so far and the cases the builder has entered. */
const SuggestContext = {
  behavior: RationaleText.min(1).max(600),
  /** Tracked paths the behavior lives in; the model reads them at HEAD, bounded. */
  where: z.array(BriefPath).max(10).default([]),
};

/** A case as the model is shown it. */
const SuggestCaseInput = z.strictObject({
  input: RationaleText.max(1000),
  expected: RationaleText.max(600).default(''),
});

/** One question to the project's model about a new eval: no chat, no tool, one answer. */
export const EvalSuggestRequest = z.discriminatedUnion('kind', [
  /** Which evals the project is missing, from what 10db finds in it. */
  z.strictObject({ kind: z.literal('evals') }),
  z.strictObject({ kind: z.literal('tighten'), ...SuggestContext }),
  z.strictObject({
    kind: z.literal('cases'),
    ...SuggestContext,
    cases: z.array(SuggestCaseInput).max(MAX_NEW_EVAL_CASES).default([]),
  }),
  z.strictObject({
    kind: z.literal('check'),
    ...SuggestContext,
    cases: z.array(SuggestCaseInput).max(MAX_NEW_EVAL_CASES).default([]),
  }),
]);
export type EvalSuggestRequest = z.output<typeof EvalSuggestRequest>;

/** A proposed example, which counts only once the builder takes it. */
export const EvalSuggestedCase = z.strictObject({
  input: z.string().min(1).max(1000),
  /** What a good answer to it does, for the builder to correct. */
  expected: z.string().min(1).max(600),
  /** What makes this input worth testing, in a line. */
  reason: z.string().max(300),
});
export type EvalSuggestedCase = z.infer<typeof EvalSuggestedCase>;

/** What in the project a suggested eval rests on. */
export const EvalEvidenceKind = {
  /** A model call no eval covers. */
  Gap: 'gap',
  /** A commit that fixed something. */
  Fix: 'fix',
  /** An open bug on the Board. */
  Bug: 'bug',
} as const;
export type EvalEvidenceKind = (typeof EvalEvidenceKind)[keyof typeof EvalEvidenceKind];

/** One thing 10db found, in the project's own words: never the model's. */
export const EvalEvidence = z.strictObject({
  kind: z.enum(EvalEvidenceKind),
  text: z.string().min(1).max(300),
  /** Where to look: `path:line`, a short commit or a task's id. */
  ref: z.string().min(1).max(300),
});
export type EvalEvidence = z.infer<typeof EvalEvidence>;

/** The most evals one ask suggests. */
export const MAX_SUGGESTED_EVALS = 5;

/** An eval the project is missing, drafted far enough to open New Eval filled in. */
export const EvalProposal = z.strictObject({
  name: z.string().min(1).max(150),
  behavior: z.string().min(1).max(600),
  /** Why this one, in a line. */
  why: z.string().max(300),
  evidence: z.array(EvalEvidence).min(1).max(4),
  /** Tracked paths the behavior lives in. */
  where: z.array(BriefPath).max(10),
  check: z.enum(EvalCheckKind),
  rule: z.string().max(400),
  cases: z.array(EvalSuggestedCase).max(5),
});
export type EvalProposal = z.infer<typeof EvalProposal>;

/** The model's answer, by what was asked; or why there is none. */
export const EvalSuggestResult = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    answer: z.discriminatedUnion('kind', [
      /** Empty when nothing in the project points at an eval worth writing. */
      z.strictObject({
        kind: z.literal('evals'),
        evals: z.array(EvalProposal).max(MAX_SUGGESTED_EVALS),
      }),
      z.strictObject({ kind: z.literal('tighten'), behavior: z.string().min(1).max(600) }),
      z.strictObject({
        kind: z.literal('cases'),
        cases: z.array(EvalSuggestedCase).min(1).max(10),
      }),
      z.strictObject({
        kind: z.literal('check'),
        check: z.enum(EvalCheckKind),
        rule: z.string().max(400),
      }),
    ]),
  }),
  z.strictObject({
    ok: z.literal(false),
    /** The project has no model to ask at all; the wizard hides its suggest buttons. */
    unavailable: z.boolean(),
    message: z.string(),
  }),
]);
export type EvalSuggestResult = z.infer<typeof EvalSuggestResult>;

/** Whether the project has a model the wizard can ask, and when not, why. */
export const EvalSuggestStatusDto = z.strictObject({
  available: z.boolean(),
  /** Why not, when it is not available; null when it is. */
  reason: z.string().nullable(),
});
export type EvalSuggestStatusDto = z.infer<typeof EvalSuggestStatusDto>;

/** Where a live run is. */
export const EvalLiveRunState = {
  Running: 'running',
  Passed: 'passed',
  Failed: 'failed',
  Stopped: 'stopped',
  TimedOut: 'timed_out',
  /** The daemon stopped or crashed under it. */
  Interrupted: 'interrupted',
  /** Spend reached the cap the builder set, and 10db stopped it. */
  Capped: 'capped',
} as const;
export type EvalLiveRunState = (typeof EvalLiveRunState)[keyof typeof EvalLiveRunState];

/** How 10db counts what a live run spends on the account it bills. */
export const EvalLiveSpend = {
  /** Read from the account's key while the run goes, so the cap stops it. */
  Live: 'live',
  /** Taken from the cost the eval's own report gives when it ends; nothing stops it at the cap. */
  Reported: 'reported',
  /** The account says nothing 10db can read about what a run spent. */
  Unmeasured: 'unmeasured',
} as const;
export type EvalLiveSpend = (typeof EvalLiveSpend)[keyof typeof EvalLiveSpend];

/** The most a live run's spend cap may be, in dollars. */
export const EVAL_LIVE_MAX_CAP_USD = 500;

/** Why a live run is refused before it starts. */
export const EvalLiveRefusal = {
  NoLive: 'no_live',
  NoSandbox: 'no_sandbox',
  DockerOff: 'docker_off',
  ManifestChanged: 'manifest_changed',
  Busy: 'busy',
  NoModels: 'no_models',
  BadModel: 'bad_model',
  /** The account's spend could not be read before the run, so its cap could not be held. */
  SpendUnreadable: 'spend_unreadable',
  /** The suite takes a key and none of the builder's accounts can pay for its provider. */
  NoAccount: 'no_account',
} as const;
export type EvalLiveRefusal = (typeof EvalLiveRefusal)[keyof typeof EvalLiveRefusal];

/** What each refusal tells whoever asked for the run: the confirm window and the agent skill say the same words. */
export const EVAL_LIVE_REFUSAL_TEXT: Readonly<Record<EvalLiveRefusal, string>> = {
  [EvalLiveRefusal.NoLive]: 'This suite records no live run settings, so 10db has no Run for it.',
  [EvalLiveRefusal.NoSandbox]: 'This 10db runs no sandbox, so it will not run a live eval.',
  [EvalLiveRefusal.DockerOff]:
    "This suite runs in Docker and the project's Docker switch is off. Turn it on in the project's settings first.",
  [EvalLiveRefusal.ManifestChanged]:
    'The suite changed since the window showed it. Open Run again to see what it will do now.',
  [EvalLiveRefusal.Busy]: 'A live eval is already running in this project.',
  [EvalLiveRefusal.NoModels]: 'This suite takes no model from 10db, so it has no models to try.',
  [EvalLiveRefusal.BadModel]: 'A picked model is not one this suite accepts.',
  [EvalLiveRefusal.SpendUnreadable]:
    "10db could not read this account's spend from OpenRouter, so it could not hold the cap. Try again, or pick another account.",
  [EvalLiveRefusal.NoAccount]:
    'None of your accounts can pay for this suite. Add one for its provider in Settings › Accounts.',
};

/** A live run the daemon will not start, with the reason the confirm window words. */
export class EvalLiveRefused extends Error {
  override readonly name = 'EvalLiveRefused';
  readonly refusal: EvalLiveRefusal;
  constructor(refusal: EvalLiveRefusal, message: string) {
    super(message);
    this.refusal = refusal;
  }
}

/** One live run of a suite: its state, exit and the output's last lines. */
export const EvalLiveRunDto = z.object({
  id: EvalLiveRunId,
  projectId: ProjectId,
  suiteKey: EvalSuiteKey,
  state: z.enum(EvalLiveRunState),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  exitCode: z.number().nullable(),
  tail: z.string(),
  costShownUsd: z.number().nullable(),
  stopRan: z.boolean(),
  /** Stop was pressed (or the run is being ended) and the run has not settled yet. */
  stopping: z.boolean(),
  /** The account the run bills; null for a run started before runs named one, or a sweep's step. */
  accountId: AccountId.nullable(),
  /** That account's label, or null when it is gone. */
  accountLabel: z.string().nullable(),
  /** How the run's spend is counted; null when it bills no account. */
  spend: z.enum(EvalLiveSpend).nullable(),
  /** The spend cap the builder set, in dollars. */
  capUsd: z.number().nullable(),
  /** What the run has spent so far, or what it cost once it ended; null when unknown. */
  spentUsd: z.number().nullable(),
});
export type EvalLiveRunDto = z.infer<typeof EvalLiveRunDto>;

/** An account a live run can bill, and how its spend would be counted. */
export const EvalLiveBillingAccountDto = z.object({
  id: AccountId,
  label: z.string(),
  kind: z.enum(AccountKind),
  spend: z.enum(EvalLiveSpend),
});
export type EvalLiveBillingAccountDto = z.infer<typeof EvalLiveBillingAccountDto>;

/**
 * Who pays for a Run, what it should cost, and the cap the confirm window starts at. Read apart from the preview,
 * by the opened Run window alone: the key limit is read from the provider with the account's key.
 */
export const EvalLiveBillingDto = z.object({
  /** The builder's accounts, not archived, that can pay for the suite's key; none when the suite takes no key. */
  accounts: z.array(EvalLiveBillingAccountDto),
  /** The provider the suite's key pays, the env var 10db hands it under, and the file it is read from instead. */
  provider: z.enum(EvalKeyProvider).nullable(),
  keyEnv: z.string().nullable(),
  keyFile: z.string().nullable(),
  /** The account kinds that can pay for that provider; empty when the suite takes no key. */
  payKinds: z.array(z.enum(AccountKind)),
  /** The account these figures are for: the one asked for, else the project's. */
  accountId: AccountId.nullable(),
  /** What the suite's last run cost; null when no run has said. */
  estimateUsd: z.number().nullable(),
  defaultCapUsd: z.number(),
  /** The limit the builder set on the account's OpenRouter key, and what is left of it; null when none. */
  keyLimitUsd: z.number().nullable(),
  keyLimitRemainingUsd: z.number().nullable(),
});
export type EvalLiveBillingDto = z.infer<typeof EvalLiveBillingDto>;

/** A task an eval window filed and that is still open, so the window links it instead of filing it again. */
export const EvalFiledTaskDto = z.object({ id: TaskId, title: z.string() });
export type EvalFiledTaskDto = z.infer<typeof EvalFiledTaskDto>;

/** What the confirm window shows before a Run: the command and everything it may touch. */
export const EvalLivePreviewDto = z.object({
  suiteKey: EvalSuiteKey,
  /** The suite's name as the manifest gives it; null when it gives none. */
  suiteLabel: z.string().nullable(),
  command: z.string(),
  stopCommand: z.string().nullable(),
  docker: z.boolean(),
  hosts: z.array(z.string()),
  envFiles: z.array(z.string()),
  /** Whether the run can reach localhost: the suite asks and the project allows it. */
  loopback: z.boolean(),
  /** The suite asks for localhost; the project's switch may keep it closed. */
  loopbackAsked: z.boolean(),
  timeoutMinutes: z.number(),
  /** How the suite takes models; null when it takes none. */
  models: EvalLiveModels.nullable(),
  lastRunCostUsd: z.number().nullable(),
  /** Hashes what the window showed; Run refuses when anything it covers changed since. */
  previewHash: z.string(),
  refusal: z.enum(EvalLiveRefusal).nullable(),
  running: EvalLiveRunDto.nullable(),
  /** The task Let 10db Pick Models filed for the suite; absent where a response doesn't read it. */
  pickModelsTask: EvalFiledTaskDto.nullable().optional(),
});
export type EvalLivePreviewDto = z.infer<typeof EvalLivePreviewDto>;

export const RunEvalLiveBody = z.strictObject({
  previewHash: z.string().min(1).max(128),
  /** The account the run bills; absent is the project's own. */
  accountId: AccountId.optional(),
  /** The spend cap in dollars; absent is the window's default. */
  capUsd: z.number().positive().max(EVAL_LIVE_MAX_CAP_USD).optional(),
});
export type RunEvalLiveBody = z.infer<typeof RunEvalLiveBody>;

/** `eval.live_run_changed`: a live run started, was asked to stop, or ended. */
export const EvalLiveRunChangedData = z.object({
  projectId: ProjectId,
  suiteKey: EvalSuiteKey,
  runId: EvalLiveRunId,
  state: z.enum(EvalLiveRunState),
});
export type EvalLiveRunChangedData = z.infer<typeof EvalLiveRunChangedData>;

export const EvalSweepKind = { Try: 'try', Cheapest: 'cheapest' } as const;
export type EvalSweepKind = (typeof EvalSweepKind)[keyof typeof EvalSweepKind];
export const EvalSweepState = {
  Running: 'running',
  Found: 'found',
  Done: 'done',
  Stopped: 'stopped',
} as const;
export type EvalSweepState = (typeof EvalSweepState)[keyof typeof EvalSweepState];
export const EvalSweepReason = {
  Capped: 'capped',
  Unreadable: 'unreadable',
  CostUnknown: 'cost_unknown',
  Interrupted: 'interrupted',
  Refused: 'refused',
  ByYou: 'by_you',
} as const;
export type EvalSweepReason = (typeof EvalSweepReason)[keyof typeof EvalSweepReason];
export const EvalSweepStepState = {
  Waiting: 'waiting',
  Running: 'running',
  Passed: 'passed',
  Failed: 'failed',
  Unreadable: 'unreadable',
  Stopped: 'stopped',
  Skipped: 'skipped',
} as const;
export type EvalSweepStepState = (typeof EvalSweepStepState)[keyof typeof EvalSweepStepState];

/** Start a sweep: the picked models (checked against the suite's manifest when it starts) and the spend cap. */
export const StartEvalSweepBody = z.strictObject({
  kind: z.enum(EvalSweepKind),
  models: z.array(z.string().min(1).max(100)).min(1).max(10),
  capUsd: z.number().positive().max(500),
  previewHash: z.string().min(1).max(128),
});
export type StartEvalSweepBody = z.infer<typeof StartEvalSweepBody>;

export const EvalSweepDto = z.object({
  id: EvalSweepId,
  projectId: ProjectId,
  suiteKey: EvalSuiteKey,
  kind: z.enum(EvalSweepKind),
  state: z.enum(EvalSweepState),
  reason: z.enum(EvalSweepReason).nullable(),
  reasonText: z.string().nullable(),
  capUsd: z.number(),
  spentUsd: z.number(),
  winner: z.string().nullable(),
  /** The task Switch to the winner filed; absent where a response doesn't read it. */
  switchTask: EvalFiledTaskDto.nullable().optional(),
  steps: z.array(
    z.object({
      model: z.string(),
      state: z.enum(EvalSweepStepState),
      estimateUsd: z.number().nullable(),
      costUsd: z.number().nullable(),
      runId: EvalLiveRunId.nullable(),
    }),
  ),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type EvalSweepDto = z.infer<typeof EvalSweepDto>;

/** A model a suite could try, with what 10db knows of it and its last result in this suite. */
export const EvalCandidateDto = z.object({
  model: z.string(),
  name: z.string().nullable(),
  intelligence: z.number().nullable(),
  outputPrice: z.number().nullable(),
  estimateUsd: z.number().nullable(),
  last: z
    .object({ passed: z.boolean(), costUsd: z.number().nullable(), at: z.string() })
    .nullable(),
});
export type EvalCandidateDto = z.infer<typeof EvalCandidateDto>;

export const EvalSwitchBody = z.strictObject({
  model: EvalModelId,
  slot: z.string().min(1).max(100).nullable(),
});
export type EvalSwitchBody = z.infer<typeof EvalSwitchBody>;

/** `eval.sweep_changed`: a sweep started, moved to its next step or ended. */
export const EvalSweepChangedData = z.object({
  projectId: ProjectId,
  suiteKey: EvalSuiteKey,
  sweepId: EvalSweepId,
  state: z.enum(EvalSweepState),
});
export type EvalSweepChangedData = z.infer<typeof EvalSweepChangedData>;
