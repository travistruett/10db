import {
  EvidenceKind,
  FOLLOW_UPS_HEADING,
  McpToolName,
  McpToolOutputs,
  StepRole,
  StepStatus,
  WatchpointLoudness,
  type EvidenceDto,
  type ReviewerAnswer,
  type StepResult,
  type WatchpointDetail,
  type WatchpointFileView,
  type WatchpointHit,
  type WatchpointHitsDto,
  type WatchpointNote,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import { listToolOpResults, type DbReader } from '@10db/db';

/** The newest note per path: a later note for a path replaces an earlier one. */
function newestPerPath(notes: readonly WatchpointNote[]): Map<string, string> {
  return new Map(notes.map((n) => [n.path, n.note]));
}

/** The agent's reason per file, from every commit of the run, the newest commit winning per path. */
export function agentNotesOf(db: DbReader, workstreamId: WorkstreamId): Map<string, string> {
  return newestPerPath(
    listToolOpResults(db, workstreamId, McpToolName.Commit).flatMap((result) => {
      const parsed = McpToolOutputs.commit.safeParse(result);
      return parsed.success ? parsed.data.watchpointNotes : [];
    }),
  );
}

const CHECKING_ROLES: readonly StepRole[] = [StepRole.Review, StepRole.Qa];

/**
 * The reviewer's check per file, from the Review and QA steps in order, each step's earlier rounds before its
 * latest result, the newest note winning per path, so the final diff keeps a Reviewer line.
 */
export function reviewerNotesOf(steps: readonly WorkstreamStep[]): Map<string, string> {
  return newestPerPath(
    steps.flatMap((s) =>
      CHECKING_ROLES.includes(s.role)
        ? [...s.earlier, ...(s.result === null ? [] : [s.result])].flatMap(
            (r) => r.watchpointNotes ?? [],
          )
        : [],
    ),
  );
}

/** A reviewer's note marks a problem with this, and a check that passed with `✓`. */
const WARNING_MARK = '⚠';
/** The emoji variation selector some writers put after the mark; spelled by code point so it stays visible. */
const VARIATION_SELECTOR = new RegExp(`^${String.fromCodePoint(0xfe0f)}`);

/** What a reviewer found wrong with each file, the newest note per path, the mark taken off. */
export function warningsIn(notes: readonly WatchpointNote[]): Map<string, string> {
  const warnings = new Map<string, string>();
  for (const [path, note] of newestPerPath(notes))
    if (note.startsWith(WARNING_MARK))
      warnings.set(path, note.slice(WARNING_MARK.length).replace(VARIATION_SELECTOR, '').trim());
  return warnings;
}

/** The latest result of each Review and QA step that finished, in order: never a round that sent the work back. */
const finishedChecks = (steps: readonly WorkstreamStep[]): StepResult[] =>
  steps.flatMap((s) =>
    CHECKING_ROLES.includes(s.role) && s.status === StepStatus.Done && s.result !== null
      ? [s.result]
      : [],
  );

/**
 * The warnings the steps that finished left on files, so a warning a fix has cleared leads nothing. Used for a card
 * refreshed after the work shipped, which keeps the lead the step at the round limit gave it, and for Updates.
 */
export function finishedWarnings(steps: readonly WorkstreamStep[]): Map<string, string> {
  return warningsIn(finishedChecks(steps).flatMap((r) => r.watchpointNotes ?? []));
}

/** When the latest finished Review or QA step that wrote a note on one of the files ended; null when none did. */
export function warnedAt(
  steps: readonly WorkstreamStep[],
  paths: ReadonlySet<string>,
): string | null {
  return (
    finishedChecks(steps).findLast((r) => r.watchpointNotes?.some((n) => paths.has(n.path)))?.at ??
    null
  );
}

/** The warnings on files a reading hit: a warning on a file no watchpoint covers is not about a watched file. */
export function warningsOnHits(
  warnings: ReadonlyMap<string, string>,
  detail: WatchpointDetail | null,
): Map<string, string> {
  const hit = new Set(detail?.hits.flatMap((h) => h.files.map((f) => f.path)));
  return new Map([...warnings].filter(([path]) => hit.has(path)));
}

/**
 * A review's notes with its warnings on watched files put first as numbered findings, ahead of any follow-up list
 * 10db appended (which is not part of the notes), so the fix is sent back with them and a card can lead with them.
 */
export function withWarningFindings(
  summary: string,
  warnings: ReadonlyMap<string, string>,
  limit: number,
): string {
  const found = [...warnings].map(
    ([path, note], i) => `${String(i + 1)}. WARNING ${path}: ${note}`,
  );
  const at = summary.indexOf(`\n${FOLLOW_UPS_HEADING}`);
  const notes = at === -1 ? summary : summary.slice(0, at);
  const tail = at === -1 ? '' : summary.slice(at);
  const head = `${found.join('\n')}\n\n`;
  const room = Math.max(0, limit - head.length - tail.length);
  return `${head}${notes.slice(0, room)}${tail}`.slice(0, limit);
}

/** The newest watchpoint evidence row, which is the current reading of the run's change. */
export function newestWatchpointRow(
  evidence: readonly EvidenceDto[],
): Extract<EvidenceDto, { kind: typeof EvidenceKind.Watchpoint }> | null {
  return (
    evidence
      .filter((e): e is Extract<EvidenceDto, { kind: typeof EvidenceKind.Watchpoint }> => {
        return e.kind === EvidenceKind.Watchpoint;
      })
      .at(-1) ?? null
  );
}

/** A Review hit's reviewer answer, when one was taken. */
export const reviewOf = (
  detail: WatchpointDetail | null,
  hit: WatchpointHit,
): ReviewerAnswer | undefined =>
  hit.watchpoint.loudness === WatchpointLoudness.Review
    ? detail?.reviews?.find((r) => r.key === hit.watchpoint.key)
    : undefined;

/** A reading's hits with the reviewer's answer on each and the notes written about each file joined on. */
export function withNotes(
  detail: WatchpointDetail,
  notes: {
    readonly agent: ReadonlyMap<string, string>;
    readonly reviewer: ReadonlyMap<string, string>;
  },
): WatchpointHitsDto['hits'] {
  return detail.hits.map((hit) => ({
    watchpoint: hit.watchpoint,
    files: hit.files.map((file): WatchpointFileView => ({
      ...file,
      agentNote: notes.agent.get(file.path) ?? null,
      reviewerNote: notes.reviewer.get(file.path) ?? null,
    })),
    review: reviewOf(detail, hit) ?? null,
  }));
}
