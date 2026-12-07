/**
 * Counts the review rounds of the last reviewed tasks: rounds used, findings per round, and whether a later
 * round's blockers were repeats or new, from the step results in a 10db database, opened read-only. It writes
 * counts into the research note between its markers; titles and finding text go only to the worksheet, a file
 * outside the repository. Manual, from the builder's own session (a lane's sandbox can't read the database);
 * never part of the gate.
 *
 *   pnpm --filter @10db/daemon measure:review-rounds [--db <path>] [--limit 50] [--project <id>]
 *     [--worksheet <absolute path>] [--write]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  blockingFindings,
  effectiveRigor,
  filedFollowUpLines,
  findingNotes,
  nonBlockingFindings,
  ProjectId,
  REVIEW_ROLES,
  reviewRound,
  Rigor,
  RIGORS,
  StepRole,
  TaskKind,
  Verdict,
  WorkstreamStep,
  type StepFinding,
  type StepResult,
} from '@10db/contracts';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { SECOND_REVIEW_SETTING_PREFIX } from '../src/delivery';
import { defaultDataDir } from '../src/runtime-files';

class ReviewRoundsReportError extends Error {
  override readonly name = 'ReviewRoundsReportError';
}

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const NOTE = join(REPO_ROOT, 'docs/architecture/research/2026-12-06-review-rounds.md');
const BEGIN = '<!-- review-rounds:begin -->';
const END = '<!-- review-rounds:end -->';

/** The roles that judge built work; a plan review judges a plan and is counted apart. */
const WORK_ROLES: readonly StepRole[] = [StepRole.Review, StepRole.Qa];

/** When the reviewer's rules changed: later rounds scoped to earlier findings, then structured findings. */
const LATER_ROUNDS_SCOPED = '2026-10-30';
const FINDINGS_STRUCTURED = '2026-12-05';
const ERAS = [
  { label: `before ${LATER_ROUNDS_SCOPED}`, from: '', to: LATER_ROUNDS_SCOPED },
  {
    label: `${LATER_ROUNDS_SCOPED} to ${FINDINGS_STRUCTURED}`,
    from: LATER_ROUNDS_SCOPED,
    to: FINDINGS_STRUCTURED,
  },
  { label: `from ${FINDINGS_STRUCTURED}`, from: FINDINGS_STRUCTURED, to: '9999' },
] as const;

/** Rounds from this number up share a row. */
const LAST_ROUND_BUCKET = 4;

const Run = z.object({
  workstreamId: z.string(),
  taskId: z.string(),
  title: z.string(),
  rigor: z.enum(Rigor).nullable(),
  kinds: z.string(),
  projectDefault: z.enum(Rigor),
  steps: z.string(),
});
const Kind = z.object({ key: z.string(), minimumRigor: z.enum(Rigor).nullable() });
const Setting = z.object({ key: z.string(), value: z.string() });
const ReviewSteps = z.array(WorkstreamStep.pick({ role: true, result: true, earlier: true }));

/** One verdict, with whether it was the run's second review, which is not a normal round. */
interface Given {
  readonly result: StepResult;
  readonly secondReview: boolean;
}

interface Round extends Given {
  readonly number: number;
  /** Follow-up tasks this verdict filed; a step that completes again lists its earlier ones too. */
  readonly newFollowUps: number;
}

/** One task's verdicts from one reviewing role, across its runs, oldest first. */
interface Reviewed {
  readonly taskId: string;
  readonly title: string;
  readonly role: StepRole;
  readonly rigor: Rigor;
  readonly rounds: readonly Round[];
}

const { values: args } = parseArgs({
  options: {
    db: { type: 'string', default: join(defaultDataDir(), '10db.sqlite') },
    limit: { type: 'string', default: '50' },
    project: { type: 'string' },
    worksheet: { type: 'string' },
    write: { type: 'boolean', default: false },
  },
});
const limit = z.coerce.number().int().positive().parse(args.limit);
const project = args.project === undefined ? null : ProjectId.parse(args.project);

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function numbered(results: readonly Given[]): Round[] {
  const filed = new Set<string>();
  return results.map((given, i) => {
    const lines = filedFollowUpLines(given.result.summary).filter((line) => !filed.has(line));
    for (const line of lines) filed.add(line);
    return {
      ...given,
      number: reviewRound({ earlier: results.slice(0, i).map((r) => r.result) }),
      newFollowUps: lines.length,
    };
  });
}

/** Every task's verdicts by role, and how many runs had steps that could not be read. */
function read(dbPath: string): { reviewed: Reviewed[]; unreadable: number } {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const runs = z.array(Run).parse(
      db
        .prepare(
          `SELECT w.id AS workstreamId, w.task_id AS taskId, t.title, t.rigor, t.kinds,
             p.default_rigor AS projectDefault, w.steps
           FROM workstreams w
           JOIN tasks t ON t.id = w.task_id
           JOIN projects p ON p.id = w.project_id
           WHERE @project IS NULL OR w.project_id = @project`,
        )
        .all({ project }),
    );
    const kinds = z
      .array(Kind)
      .parse(db.prepare('SELECT key, minimum_rigor AS minimumRigor FROM kinds').all());
    const secondReviews = new Map(
      z
        .array(Setting)
        .parse(db.prepare('SELECT key, value FROM app_settings').all())
        .filter((s) => s.key.startsWith(SECOND_REVIEW_SETTING_PREFIX))
        .flatMap((s) => {
          // A record without its time cannot say which verdict was the second review.
          const asked = z.iso.datetime().safeParse(jsonOf(s.value));
          return asked.success
            ? [[s.key.slice(SECOND_REVIEW_SETTING_PREFIX.length), asked.data] as const]
            : [];
        }),
    );

    let unreadable = 0;
    const tasks = new Map<
      string,
      { title: string; rigor: Rigor; roles: Map<StepRole, Map<string, Given>> }
    >();
    for (const run of runs) {
      const steps = ReviewSteps.safeParse(jsonOf(run.steps));
      if (!steps.success) {
        unreadable += 1;
        continue;
      }
      const verdicts = steps.data
        .filter((step) => REVIEW_ROLES.includes(step.role))
        .flatMap((step) =>
          [...step.earlier, ...(step.result ? [step.result] : [])]
            .filter((result) => result.verdict !== null)
            .map((result) => ({ role: step.role, result })),
        )
        .sort((a, b) => a.result.at.localeCompare(b.result.at));
      if (verdicts.length === 0) continue;
      const asked = secondReviews.get(run.workstreamId);
      const second = asked === undefined ? undefined : verdicts.find((v) => v.result.at > asked);
      const task = tasks.get(run.taskId) ?? {
        title: run.title,
        rigor: effectiveRigor({
          rigor: run.rigor,
          projectDefault: run.projectDefault,
          taskKinds: z.array(TaskKind).parse(jsonOf(run.kinds)),
          kinds,
        }),
        roles: new Map<StepRole, Map<string, Given>>(),
      };
      tasks.set(run.taskId, task);
      for (const verdict of verdicts) {
        const given = task.roles.get(verdict.role) ?? new Map<string, Given>();
        task.roles.set(verdict.role, given);
        // Keyed by session and time, so a result a later run carried over counts once.
        const id = `${verdict.result.sessionId} ${verdict.result.at}`;
        given.set(id, {
          result: verdict.result,
          secondReview: verdict === second || (given.get(id)?.secondReview ?? false),
        });
      }
    }

    const reviewed = [...tasks].flatMap(([taskId, task]) =>
      [...task.roles].map(([role, given]) => ({
        taskId,
        title: task.title,
        role,
        rigor: task.rigor,
        rounds: numbered(
          [...given.values()].sort((a, b) => a.result.at.localeCompare(b.result.at)),
        ),
      })),
    );
    return { reviewed, unreadable };
  } finally {
    db.close();
  }
}

/** The roles' verdicts of the `limit` tasks with the newest review or QA verdict. */
function newest(all: readonly Reviewed[]): Reviewed[] {
  const last = new Map<string, string>();
  for (const unit of all) {
    if (!WORK_ROLES.includes(unit.role)) continue;
    const at = unit.rounds.at(-1)?.result.at ?? '';
    if (at > (last.get(unit.taskId) ?? '')) last.set(unit.taskId, at);
  }
  const kept = new Set(
    [...last]
      .sort(([, a], [, b]) => b.localeCompare(a))
      .slice(0, limit)
      .map(([taskId]) => taskId),
  );
  return all.filter((unit) => kept.has(unit.taskId));
}

/** Every split a table has a row for: all tasks, each rigor, and the era of the task's first verdict. */
const SPLITS: readonly { label: string; has: (unit: Reviewed) => boolean }[] = [
  { label: 'all', has: () => true },
  ...RIGORS.map((rigor) => ({ label: rigor, has: (unit: Reviewed) => unit.rigor === rigor })),
  ...ERAS.map((era) => ({
    label: era.label,
    has: (unit: Reviewed) => {
      const first = unit.rounds[0]?.result.at ?? '';
      return first >= era.from && first < era.to;
    },
  })),
];

const sum = <T>(items: readonly T[], of: (item: T) => number): number =>
  items.reduce((total, item) => total + of(item), 0);

const row = (...cells: readonly (string | number)[]): string => `| ${cells.join(' | ')} |`;

const head = (...names: readonly string[]): string[] => [
  row(...names),
  row(...names.map((_, i) => (i < 2 ? '---' : '---:'))),
];

/** A row for each role and split that has any task. */
function rowsBySplit(
  units: readonly Reviewed[],
  roles: readonly StepRole[],
  rows: (role: StepRole, split: string, of: readonly Reviewed[]) => string[],
): string[] {
  return roles.flatMap((role) =>
    SPLITS.flatMap((split) => {
      const of = units.filter((unit) => unit.role === role && split.has(unit));
      return of.length === 0 ? [] : rows(role, split.label, of);
    }),
  );
}

const bucket = (round: number): number => Math.min(round, LAST_ROUND_BUCKET);
const BUCKETS = Array.from({ length: LAST_ROUND_BUCKET }, (_, i) => i + 1);
const bucketLabel = (n: number): string =>
  n === LAST_ROUND_BUCKET ? `${String(n)} or more` : String(n);

/** A later round's blockers by what the reviewer said of each; one it said nothing of is unclassified. */
function origins(findings: readonly StepFinding[]) {
  const counts = { repeat: 0, fromFix: 0, newRisk: 0, unclassified: 0 };
  for (const finding of findings) {
    if (finding.earlier !== null) counts.repeat += 1;
    else if (finding.fromFix) counts.fromFix += 1;
    else if (finding.newRisk !== null) counts.newRisk += 1;
    else counts.unclassified += 1;
  }
  return counts;
}

function tables(units: readonly Reviewed[], roles: readonly StepRole[]): string[] {
  const used = rowsBySplit(units, roles, (role, split, of) => {
    const rounds = of.map((unit) => bucket(Math.max(...unit.rounds.map((r) => r.number))));
    return [
      row(
        role,
        split,
        of.length,
        ...BUCKETS.map((n) => rounds.filter((r) => r === n).length),
        of.filter((unit) => unit.rounds.at(-1)?.result.verdict === Verdict.Reject).length,
      ),
    ];
  });
  const perRound = rowsBySplit(units, roles, (role, split, of) =>
    BUCKETS.flatMap((n) => {
      const at = of.flatMap((unit) => unit.rounds.filter((r) => bucket(r.number) === n));
      if (at.length === 0) return [];
      return [
        row(
          role,
          split,
          bucketLabel(n),
          at.length,
          at.filter((r) => r.result.verdict === Verdict.Reject).length,
          sum(at, (r) => blockingFindings(r.result).length),
          sum(at, (r) => nonBlockingFindings(r.result).length),
          at.filter((r) => r.secondReview).length,
        ),
      ];
    }),
  );
  const later = rowsBySplit(units, roles, (role, split, of) => {
    const at = of.flatMap((unit) => unit.rounds.filter((r) => r.number > 1));
    if (at.length === 0) return [];
    const found = origins(at.flatMap((r) => blockingFindings(r.result)));
    return [
      row(
        role,
        split,
        at.filter((r) => r.result.verdict === Verdict.Reject).length,
        found.repeat,
        found.fromFix,
        found.newRisk,
        found.unclassified,
        sum(at, (r) => r.newFollowUps),
      ),
    ];
  });
  return [
    'Tasks by the rounds they used:',
    '',
    ...head(
      'Role',
      'Split',
      'Tasks',
      ...BUCKETS.map((n) => `Round ${bucketLabel(n)}`),
      'Last verdict a rejection',
    ),
    ...used,
    '',
    'Findings per round:',
    '',
    ...head(
      'Role',
      'Split',
      'Round',
      'Verdicts',
      'Rejections',
      'Blocking',
      'Non-blocking',
      'Second reviews',
    ),
    ...perRound,
    '',
    'Round 2 on, new or repeat (blockers, then the follow-ups first filed there):',
    '',
    ...head(
      'Role',
      'Split',
      'Rejections',
      'Repeat',
      'Caused by the fix',
      'New security or data loss',
      'Unclassified',
      'Follow-ups filed',
    ),
    ...later,
  ];
}

function report(units: readonly Reviewed[], unreadable: number): string {
  const dates = units
    .flatMap((unit) => unit.rounds.map((r) => r.result.at.slice(0, 10)))
    .sort((a, b) => a.localeCompare(b));
  const tasks = new Set(units.map((unit) => unit.taskId)).size;
  return [
    BEGIN,
    `Counted ${new Date().toISOString().slice(0, 10)} over ${String(tasks)} tasks (asked for ${String(limit)}${project === null ? '' : ', one project'}) with a review or QA verdict, verdicts from ${dates[0] ?? '-'} to ${dates.at(-1) ?? '-'}. Runs left out because their steps could not be read: ${String(unreadable)}.`,
    '',
    '### Review and QA',
    '',
    ...tables(units, WORK_ROLES),
    '',
    '### Plan review (the same tasks)',
    '',
    ...tables(units, [StepRole.PlanReview]),
    END,
  ].join('\n');
}

function findingLine(finding: StepFinding): string {
  const marks = [
    finding.blocking ? 'blocking' : 'not blocking',
    ...(finding.earlier === null ? [] : [`repeats ${String(finding.earlier)}`]),
    ...(finding.fromFix ? ['from the fix'] : []),
    ...(finding.newRisk === null ? [] : [`new ${finding.newRisk}`]),
  ];
  return `- [${marks.join(', ')}] ${finding.location ?? ''} ${finding.text}`;
}

/** Every round of each task and role with an unclassified later blocker, to be sorted by reading. */
function worksheet(units: readonly Reviewed[]): string {
  return units
    .filter((unit) =>
      unit.rounds.some((r) => r.number > 1 && origins(blockingFindings(r.result)).unclassified > 0),
    )
    .flatMap((unit) => [
      `## ${unit.title} (${unit.taskId}, ${unit.role}, ${unit.rigor})`,
      ...unit.rounds.flatMap((r) => [
        '',
        `### Round ${String(r.number)}: ${r.result.verdict ?? ''}, ${r.result.at}${r.secondReview ? ', second review' : ''}`,
        '',
        ...(r.result.findings?.length
          ? r.result.findings.map(findingLine)
          : [findingNotes(r.result.summary)]),
      ]),
      '',
    ])
    .join('\n');
}

function writeWorksheet(path: string, text: string): void {
  const inRepo = relative(REPO_ROOT, resolve(path));
  if (!isAbsolute(path) || !(inRepo.startsWith('..') || isAbsolute(inRepo)))
    throw new ReviewRoundsReportError(
      `--worksheet holds task titles and finding text: give an absolute path outside ${REPO_ROOT}`,
    );
  writeFileSync(path, text);
}

function main(): void {
  const { reviewed, unreadable } = read(args.db);
  const units = newest(reviewed);
  const out = report(units, unreadable);
  console.info(out);
  if (args.worksheet !== undefined) writeWorksheet(args.worksheet, worksheet(units));
  if (!args.write) return;
  const text = readFileSync(NOTE, 'utf8');
  const from = text.indexOf(BEGIN);
  const to = text.indexOf(END);
  if (from < 0 || to < from)
    throw new ReviewRoundsReportError(`${NOTE} has no ${BEGIN} … ${END} markers`);
  writeFileSync(NOTE, `${text.slice(0, from)}${out}${text.slice(to + END.length)}`);
}

main();
