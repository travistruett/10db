/**
 * Counts the calls judged lanes make per task and per session, before and after their brief let them
 * chain plain commands with `&&`, from the builder's Claude Code transcripts. A session counts as after
 * when its brief holds the chain sentence. Only comparable tasks are counted: ones that started in the
 * window, ran on one of the two briefs, have gone quiet, and ran a set of steps that tasks on the other
 * brief ran too. It writes the tables into the research note between its markers. Manual, from the
 * builder's own session (a lane's sandbox can't read the transcripts); never part of the gate.
 *
 *   pnpm --filter @10db/daemon measure:lane-calls [--days 30] [--write]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { CHAIN_SENTENCE, JUDGED_BRIEF_MARKS } from '../src/briefing';
import { laneTranscripts, linesOf, textOf } from './lane-transcripts';

class LaneCallsError extends Error {
  override readonly name = 'LaneCallsError';
}

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const NOTE = join(REPO_ROOT, 'docs/architecture/research/2026-11-29-lane-calls-per-task.md');
const BEGIN = '<!-- lane-calls:begin -->';
const END = '<!-- lane-calls:end -->';
const LANE_BRIEF = 'You are working on one task';
const STEP_LINE = /Your step: \d+ of \d+, ([^,\n]+), as /;
const TASK_LINE = /^Task: (.+)$/m;
/** A lane's project folder up to its project id's tail: what two copies of one project share. */
const PROJECT_FOLDER = /^.*?-[0-9a-f]{6}(?=-)/;
const AND_CHAIN = '&&';
const DAY_MS = 24 * 60 * 60 * 1000;
/** A task with a session this recent may still be running, so its count is not whole yet. */
const QUIET_MS = DAY_MS;

const Period = { Before: 'before', After: 'after' } as const;
type Period = (typeof Period)[keyof typeof Period];

const BashInput = z.looseObject({ command: z.string() });

interface Counts {
  /** Distinct assistant message ids: each is one model response, and each resends the context. */
  readonly responses: number;
  readonly bash: number;
  readonly chained: number;
}

/** One judged lane session. */
interface Session extends Counts {
  /** The project and the title its brief names: one copy of the repository can hold several tasks. */
  readonly task: string;
  readonly role: string;
  readonly period: Period;
  readonly startedAt: number;
  readonly endedAt: number;
}

interface Task {
  /** The roles its sessions ran, as one label. */
  readonly steps: string;
  readonly period: Period;
  readonly sessions: readonly Session[];
}

const { values: args } = parseArgs({
  options: {
    days: { type: 'string', default: '30' },
    write: { type: 'boolean', default: false },
  },
});
const days = z.coerce.number().int().positive().parse(args.days);

/** A transcript's counts, or null when it is not a judged lane's session on a task. */
function sessionOf(path: string, worktree: string): Session | null {
  const lines = linesOf(path);
  const first = lines.find((l) => l.type === 'user');
  const brief = first === undefined ? null : textOf(first);
  if (!brief?.includes(LANE_BRIEF)) return null;
  if (!JUDGED_BRIEF_MARKS.some((mark) => brief.includes(mark))) return null;
  const title = TASK_LINE.exec(brief)?.[1];
  const times = lines.flatMap((l) => (l.timestamp === undefined ? [] : [Date.parse(l.timestamp)]));
  if (title === undefined || times.length === 0) return null;
  const ids = new Set<string>();
  let bash = 0;
  let chained = 0;
  for (const line of lines) {
    if (line.type !== 'assistant' || line.message === undefined) continue;
    if (line.message.id !== undefined) ids.add(line.message.id);
    const content = line.message.content;
    if (typeof content === 'string') continue;
    for (const block of content) {
      if (block.type !== 'tool_use' || block.name !== 'Bash') continue;
      bash += 1;
      const input = BashInput.safeParse(block.input);
      if (input.success && input.data.command.includes(AND_CHAIN)) chained += 1;
    }
  }
  return {
    task: `${PROJECT_FOLDER.exec(worktree)?.[0] ?? worktree}\n${title}`,
    role: STEP_LINE.exec(brief)?.[1] ?? 'unknown',
    period: brief.includes(CHAIN_SENTENCE) ? Period.After : Period.Before,
    startedAt: times.reduce((a, b) => Math.min(a, b)),
    endedAt: times.reduce((a, b) => Math.max(a, b)),
    responses: ids.size,
    bash,
    chained,
  };
}

/** The tasks the two briefs can be compared on, and how many of the window's tasks were left out. */
function comparable(sessions: readonly Session[], now: number) {
  const byTask = new Map<string, Session[]>();
  for (const session of sessions) {
    const of = byTask.get(session.task);
    if (of === undefined) byTask.set(session.task, [session]);
    else of.push(session);
  }
  let bothBriefs = 0;
  let running = 0;
  const settled: Task[] = [];
  for (const of of byTask.values()) {
    // A task that began before the window may have sessions Claude Code has already deleted.
    if (of.some((s) => s.startedAt < now - days * DAY_MS)) continue;
    const periods = new Set(of.map((s) => s.period));
    if (periods.size > 1) bothBriefs += 1;
    else if (of.some((s) => s.endedAt > now - QUIET_MS)) running += 1;
    else
      settled.push({
        steps: [...new Set(of.map((s) => s.role))].sort().join(' + '),
        period: periods.has(Period.After) ? Period.After : Period.Before,
        sessions: of,
      });
  }
  const tasks = settled.filter((task) =>
    settled.some((other) => other.steps === task.steps && other.period !== task.period),
  );
  return { tasks, bothBriefs, running, unmatched: settled.length - tasks.length };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

const fixed = (n: number): string => n.toFixed(1);
const share = (part: number, whole: number): string =>
  whole === 0 ? '-' : `${((100 * part) / whole).toFixed(0)}%`;

const summed = (of: readonly Counts[]): Counts =>
  of.reduce(
    (a, b) => ({
      responses: a.responses + b.responses,
      bash: a.bash + b.bash,
      chained: a.chained + b.chained,
    }),
    { responses: 0, bash: 0, chained: 0 },
  );

/** A row of counts over `units` (sessions, or tasks with their sessions summed). */
function countsRow(
  label: string,
  units: readonly Counts[],
  sessions: number,
  tasks: number,
): string {
  const responses = units.map((u) => u.responses);
  const { bash, chained } = summed(units);
  return `| ${label} | ${String(tasks)} | ${String(sessions)} | ${fixed(median(responses))} | ${fixed(mean(responses))} | ${fixed(units.length === 0 ? 0 : bash / units.length)} | ${share(chained, bash)} |`;
}

function table(sessions: readonly Session[], now: number): string {
  const head = (unit: string) => [
    `| ${unit} | Tasks | Sessions | Median responses | Mean responses | Bash calls | Bash chained with \`&&\` |`,
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  const { tasks, bothBriefs, running, unmatched } = comparable(sessions, now);
  const periods = Object.values(Period);
  const taskRows = [...Map.groupBy(tasks, (t) => t.steps)]
    // The steps most tasks ran come first: they say the most.
    .sort(([, a], [, b]) => b.length - a.length)
    .flatMap(([steps, same]) =>
      periods.map((period) => {
        const of = same.filter((t) => t.period === period);
        return countsRow(
          `${steps}, ${period}`,
          of.map((t) => summed(t.sessions)),
          of.reduce((a, t) => a + t.sessions.length, 0),
          of.length,
        );
      }),
    );
  const roles = [...new Set(tasks.flatMap((t) => t.sessions.map((s) => s.role)))].sort();
  const roleRows = roles.flatMap((role) =>
    periods.map((period) => {
      const of = tasks.flatMap((t) => t.sessions).filter((s) => s.role === role);
      const side = of.filter((s) => s.period === period);
      return countsRow(
        `${role}, ${period}`,
        side,
        side.length,
        new Set(side.map((s) => s.task)).size,
      );
    }),
  );
  return [
    BEGIN,
    '',
    `Counted ${new Date(now).toISOString().slice(0, 10)} over comparable judged lane tasks that started in the last ${String(days)} days. Left out: ${String(bothBriefs)} that ran on both briefs, ${String(running)} with a session in the last 24 hours, ${String(unmatched)} whose steps only one side ran.`,
    '',
    'Per task, by the steps it ran (its sessions summed):',
    '',
    ...head('Steps, period'),
    ...taskRows,
    '',
    'Per session, by role, over the same tasks:',
    '',
    ...head('Role, period'),
    ...roleRows,
    '',
    END,
  ].join('\n');
}

function main(): void {
  // Every transcript is read, so a task that began before the window is known as one.
  const sessions = laneTranscripts(Number.POSITIVE_INFINITY).flatMap(({ path, worktree }) => {
    const session = sessionOf(path, worktree);
    return session === null ? [] : [session];
  });
  const out = table(sessions, Date.now());
  console.info(out);
  if (!args.write) return;
  const text = readFileSync(NOTE, 'utf8');
  const from = text.indexOf(BEGIN);
  const to = text.indexOf(END);
  if (from < 0 || to < from) throw new LaneCallsError(`${NOTE} has no ${BEGIN} … ${END} markers`);
  writeFileSync(NOTE, `${text.slice(0, from)}${out}${text.slice(to + END.length)}`);
}

main();
