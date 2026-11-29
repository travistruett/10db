/**
 * Counts the calls judged lanes make per session and per task, before and after their brief let them
 * chain plain commands with `&&`, from the builder's Claude Code transcripts. A session counts as after
 * when its brief holds the chain sentence. It writes the table into the research note between its
 * markers. Manual, from the builder's own session (a lane's sandbox can't read the transcripts); never
 * part of the gate.
 *
 *   pnpm --filter @10db/daemon measure:lane-calls [--days 14] [--write]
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
const AND_CHAIN = '&&';

const Period = { Before: 'before', After: 'after' } as const;
type Period = (typeof Period)[keyof typeof Period];

const BashInput = z.looseObject({ command: z.string() });

/** One judged lane session's counts. */
interface Session {
  readonly worktree: string;
  readonly role: string;
  readonly period: Period;
  /** Distinct assistant message ids: each is one model response, and each resends the context. */
  readonly responses: number;
  readonly bash: number;
  readonly chained: number;
}

const { values: args } = parseArgs({
  options: {
    days: { type: 'string', default: '14' },
    write: { type: 'boolean', default: false },
  },
});
const days = z.coerce.number().int().positive().parse(args.days);

/** A transcript's counts, or null when it is not a judged lane's session. */
function sessionOf(path: string, worktree: string): Session | null {
  const lines = linesOf(path);
  const first = lines.find((l) => l.type === 'user');
  const brief = first === undefined ? null : textOf(first);
  if (!brief?.includes(LANE_BRIEF)) return null;
  if (!JUDGED_BRIEF_MARKS.some((mark) => brief.includes(mark))) return null;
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
    worktree,
    role: STEP_LINE.exec(brief)?.[1] ?? 'unknown',
    period: brief.includes(CHAIN_SENTENCE) ? Period.After : Period.Before,
    responses: ids.size,
    bash,
    chained,
  };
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

/** A row of counts over `units` (sessions, or tasks with their sessions summed). */
function countsRow(
  label: string,
  units: readonly Session[],
  sessions: number,
  tasks: number,
): string {
  const responses = units.map((u) => u.responses);
  const bash = units.reduce((a, u) => a + u.bash, 0);
  const chained = units.reduce((a, u) => a + u.chained, 0);
  return `| ${label} | ${String(tasks)} | ${String(sessions)} | ${fixed(median(responses))} | ${fixed(mean(responses))} | ${fixed(units.length === 0 ? 0 : bash / units.length)} | ${share(chained, bash)} |`;
}

/** Each task's sessions in a period summed into one unit, so a row counts calls per task. */
function perTask(sessions: readonly Session[]): Session[] {
  const byTask = new Map<string, Session>();
  for (const s of sessions) {
    const was = byTask.get(s.worktree);
    byTask.set(
      s.worktree,
      was === undefined
        ? s
        : {
            ...was,
            responses: was.responses + s.responses,
            bash: was.bash + s.bash,
            chained: was.chained + s.chained,
          },
    );
  }
  return [...byTask.values()];
}

const taskCount = (sessions: readonly Session[]): number =>
  new Set(sessions.map((s) => s.worktree)).size;

function table(sessions: readonly Session[]): string {
  const head = (unit: string) => [
    `| ${unit} | Tasks | Sessions | Median responses | Mean responses | Bash calls | Bash chained with \`&&\` |`,
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  const periods = Object.values(Period);
  const roles = [...new Set(sessions.map((s) => s.role))].sort();
  const taskRows = periods.map((period) => {
    const of = sessions.filter((s) => s.period === period);
    return countsRow(period, perTask(of), of.length, taskCount(of));
  });
  const roleRows = roles.flatMap((role) =>
    periods.map((period) => {
      const of = sessions.filter((s) => s.role === role && s.period === period);
      return countsRow(`${role}, ${period}`, of, of.length, taskCount(of));
    }),
  );
  return [
    BEGIN,
    `Counted ${new Date().toISOString().slice(0, 10)} over the last ${String(days)} days of judged lane transcripts.`,
    '',
    'Per task (its judged sessions in the period summed):',
    '',
    ...head('Period'),
    ...taskRows,
    '',
    'Per session, by role:',
    '',
    ...head('Role, period'),
    ...roleRows,
    END,
  ].join('\n');
}

function main(): void {
  const sessions = laneTranscripts(days).flatMap(({ path, worktree }) => {
    const session = sessionOf(path, worktree);
    return session === null ? [] : [session];
  });
  const out = table(sessions);
  console.info(out);
  if (!args.write) return;
  const text = readFileSync(NOTE, 'utf8');
  const from = text.indexOf(BEGIN);
  const to = text.indexOf(END);
  if (from < 0 || to < from) throw new LaneCallsError(`${NOTE} has no ${BEGIN} … ${END} markers`);
  writeFileSync(NOTE, `${text.slice(0, from)}${out}${text.slice(to + END.length)}`);
}

main();
