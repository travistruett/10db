/**
 * Measures lane prompt-cache writes before and after lanes set `promptCacheTtl: '5m'`, from the builder's
 * Claude Code transcripts: the share of cache writes that are 1-hour writes, and the input-side tokens per
 * session weighted at API prices (input 1, cache read 0.1, 5-minute write 1.25, 1-hour write 2). A session
 * counts as after when its first line is at or past `--since`. It writes the table into the research note
 * between its markers. Manual, from the builder's own session (a lane's sandbox can't read the
 * transcripts); never part of the gate.
 *
 *   pnpm --filter @10db/daemon exec tsx scripts/lane-cache.ts --since 2026-12-01T00:00:00Z [--days 14] [--write]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { laneTranscripts, linesOf } from './lane-transcripts';

class LaneCacheError extends Error {
  override readonly name = 'LaneCacheError';
}

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const NOTE = join(REPO_ROOT, 'docs/architecture/research/2026-11-30-lane-prompt-cache-ttl.md');
const BEGIN = '<!-- lane-cache:begin -->';
const END = '<!-- lane-cache:end -->';

/** API price weights relative to base input. */
const Weight = { Input: 1, Read: 0.1, Write5m: 1.25, Write1h: 2 } as const;

const Period = { Before: 'before', After: 'after' } as const;
type Period = (typeof Period)[keyof typeof Period];

/** One lane session's input-side token totals, each response counted once. */
interface Session {
  readonly period: Period;
  readonly input: number;
  readonly read: number;
  readonly write5m: number;
  readonly write1h: number;
}

const { values: args } = parseArgs({
  options: {
    since: { type: 'string' },
    days: { type: 'string', default: '14' },
    write: { type: 'boolean', default: false },
  },
});
const since = z.iso.datetime({ offset: true }).parse(args.since);
const sinceMs = Date.parse(since);
const days = z.coerce.number().int().positive().parse(args.days);

/** A transcript's totals, or null when it has no first timestamp. */
function sessionOf(path: string): Session | null {
  const lines = linesOf(path);
  const stamp = lines.find((l) => l.timestamp !== undefined)?.timestamp;
  if (stamp === undefined) return null;
  const seen = new Set<string>();
  const totals = { input: 0, read: 0, write5m: 0, write1h: 0 };
  for (const line of lines) {
    const message = line.message;
    const usage = message?.usage;
    if (line.type !== 'assistant' || usage === undefined) continue;
    // Claude Code writes one line per content block, each carrying the response's whole usage.
    if (message?.id !== undefined) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
    }
    const split = usage.cache_creation;
    const write1h = split?.ephemeral_1h_input_tokens ?? 0;
    // Without the split, a write is counted at the 5-minute rate.
    const write5m =
      split?.ephemeral_5m_input_tokens ?? (usage.cache_creation_input_tokens ?? 0) - write1h;
    totals.input += usage.input_tokens ?? 0;
    totals.read += usage.cache_read_input_tokens ?? 0;
    totals.write5m += write5m;
    totals.write1h += write1h;
  }
  return { period: Date.parse(stamp) >= sinceMs ? Period.After : Period.Before, ...totals };
}

const weighted = (s: Session): number =>
  s.input * Weight.Input +
  s.read * Weight.Read +
  s.write5m * Weight.Write5m +
  s.write1h * Weight.Write1h;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

const thousands = (n: number): string => `${(n / 1000).toFixed(0)}k`;

function row(period: Period, sessions: readonly Session[]): string {
  const write5m = sessions.reduce((a, s) => a + s.write5m, 0);
  const write1h = sessions.reduce((a, s) => a + s.write1h, 0);
  const writes = write5m + write1h;
  const share = writes === 0 ? '-' : `${((100 * write1h) / writes).toFixed(1)}%`;
  const costs = sessions.map(weighted);
  const mean = costs.length === 0 ? 0 : costs.reduce((a, b) => a + b, 0) / costs.length;
  return `| ${period} | ${String(sessions.length)} | ${thousands(writes)} | ${share} | ${thousands(median(costs))} | ${thousands(mean)} |`;
}

function table(sessions: readonly Session[]): string {
  return [
    BEGIN,
    `Measured ${new Date().toISOString().slice(0, 10)} over the last ${String(days)} days of lane transcripts; after means a session started at or past ${since}.`,
    '',
    '| Period | Sessions | Cache writes | 1-hour share of writes | Median weighted input per session | Mean weighted input per session |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...Object.values(Period).map((p) =>
      row(
        p,
        sessions.filter((s) => s.period === p),
      ),
    ),
    END,
  ].join('\n');
}

function main(): void {
  const sessions = laneTranscripts(days).flatMap(({ path }) => {
    const session = sessionOf(path);
    return session === null ? [] : [session];
  });
  const out = table(sessions);
  console.info(out);
  if (!args.write) return;
  const text = readFileSync(NOTE, 'utf8');
  const from = text.indexOf(BEGIN);
  const to = text.indexOf(END);
  if (from < 0 || to < from) throw new LaneCacheError(`${NOTE} has no ${BEGIN} … ${END} markers`);
  writeFileSync(NOTE, `${text.slice(0, from)}${out}${text.slice(to + END.length)}`);
}

main();
