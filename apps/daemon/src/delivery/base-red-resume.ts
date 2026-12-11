import { BaseVerdict, WorkstreamState as S, type ProjectId } from '@10db/contracts';
import {
  baseGateVerdictsAt,
  getProject,
  getWorkstreamRow,
  listEvidence,
  listWorkstreamRows,
  type DbReader,
} from '@10db/db';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import type { Git } from '../git';
import type { Logger } from '../log';
import { batchBaseRef, hasLocalBase } from './base-ref';
import {
  asHeldRun,
  heldOnBranch,
  moveHeldAt,
  openBaseRedCards,
  sendToGate,
  syncBaseRedCards,
  turnOn,
  type HeldRow,
} from './base-red-hold';
import { pickTurn, resumeDecision } from './base-red-resume-rule';
import { checkoutOf } from './checkout';

/** How often a card's `origin/<base>` is fetched, at most, while a run waits on it. */
export const BASE_RED_FETCH_MS = 5 * 60_000;

/** Where a held run reads its base's tip: the shared folder's HEAD, a copy's local branch, or origin's. */
type TipSource =
  | { readonly kind: 'head'; readonly repo: string }
  | { readonly kind: 'ref'; readonly repo: string; readonly ref: string; readonly fetch: boolean };

function tipSourceOf(db: DbReader, row: HeldRow): TipSource {
  const repo = getProject(db, row.projectId).repoPath;
  if (row.batchId === null || checkoutOf(db, row) === repo) return { kind: 'head', repo };
  return {
    kind: 'ref',
    repo,
    ref: batchBaseRef(db, row.batchId),
    fetch: !hasLocalBase(db, row.batchId),
  };
}

const sourceKey = (source: TipSource): string =>
  source.kind === 'head' ? `head:${source.repo}` : `ref:${source.repo}:${source.ref}`;

/** The failure keys of the newest record at `tip` when it is red; null when it is green or there is none. */
function redAt(db: DbReader, row: HeldRow, tip: string): readonly string[] | null {
  const gate = listEvidence(db, row.id)
    .filter((evidence) => evidence.kind === 'gate')
    .at(-1);
  if (gate === undefined) return null;
  const [newest] = baseGateVerdictsAt(db, row.projectId, gate.command, tip);
  return newest?.verdict === BaseVerdict.Red ? newest.keys : null;
}

export interface BaseRedResume {
  /** Reads each card's tip and moves its held runs as `base-red-resume-rule.ts` decides. */
  tick(): Promise<void>;
}

/**
 * The resume of runs held on a red base (`specs/2026-11-26-base-red-gate-waits-for-the-base-design.md` §6),
 * called from the daemon's minute timer. Per card, it reads the tip, moves each held run whose base at the
 * tip has a red record holding every one of its keys, and, while no run gates in the card's turn, sends the
 * due run whose last gate is oldest to gate in it. It fetches only, never merges, and only while a run waits.
 * It also withdraws an open card that no run waits on or gates in the turn of.
 */
export function createBaseRedResume(deps: {
  readonly state: StateStore;
  readonly git: Pick<Git, 'head' | 'commitAt'>;
  /** Updates `origin/<branch>` in `repo`, as the base update's fetch does. */
  readonly fetch: (repo: string, branch: string) => Promise<void>;
  readonly clock: Clock;
  /** A run went to gate: the scheduler looks for work. */
  readonly onLaneFreed: () => void;
  readonly logger: Logger;
}): BaseRedResume {
  const db = deps.state.db;
  const fetchedAt = new Map<string, number>();

  async function tipOf(source: TipSource, branch: string): Promise<string | null> {
    if (source.kind === 'head') return deps.git.head(source.repo);
    if (source.fetch) {
      const key = `${source.repo}\0${branch}`;
      const now = deps.clock.now().getTime();
      const last = fetchedAt.get(key);
      if (last === undefined || now - last >= BASE_RED_FETCH_MS) {
        fetchedAt.set(key, now);
        try {
          await deps.fetch(source.repo, branch);
        } catch (error) {
          deps.logger.warn({ branch, err: String(error) }, 'base of held runs not fetched');
          return null;
        }
      }
    }
    return deps.git.commitAt(source.repo, source.ref);
  }

  async function card(projectId: ProjectId, branch: string): Promise<void> {
    const held = heldOnBranch(db, projectId, branch);
    const tips = new Map<string, string | null>();
    const tipFor = new Map<string, string>();
    for (const row of held) {
      const source = tipSourceOf(db, row);
      const key = sourceKey(source);
      if (!tips.has(key)) tips.set(key, await tipOf(source, branch).catch(() => null));
      const tip = tips.get(key);
      if (tip !== null && tip !== undefined) tipFor.set(row.id, tip);
    }
    const sent = deps.state.write((ctx) => {
      const due: ReturnType<typeof asHeldRun>[] = [];
      for (const before of held) {
        const tip = tipFor.get(before.id);
        const now = getWorkstreamRow(ctx.tx, before.id);
        // A run that moved since it was read (answered, retried, cancelled) is no longer this tick's.
        if (tip === undefined || now.state !== S.WaitingHuman || now.nextAction.kind !== 'base_red')
          continue;
        const row: HeldRow = { ...now, nextAction: now.nextAction };
        const decision = resumeDecision({
          heldAt: row.nextAction.heldAt,
          tip,
          keys: row.nextAction.keys,
          redAtTip: redAt(ctx.tx, row, tip),
        });
        if (decision === 'move') moveHeldAt(ctx, row, tip);
        if (decision === 'due') due.push(asHeldRun(ctx.tx, row));
      }
      const next = turnOn(ctx.tx, projectId, branch) === null ? pickTurn(due) : null;
      if (next !== null) sendToGate(ctx, next.row, true, `${branch} changed; gating in its turn`);
      syncBaseRedCards(ctx, projectId, branch);
      return next !== null;
    });
    if (sent) deps.onLaneFreed();
  }

  return {
    async tick() {
      const cards = new Map<string, { projectId: ProjectId; branch: string }>();
      for (const run of listWorkstreamRows(db, { states: [S.WaitingHuman] }))
        if (run.nextAction.kind === 'base_red')
          cards.set(`${run.projectId}\0${run.nextAction.branch}`, {
            projectId: run.projectId,
            branch: run.nextAction.branch,
          });
      // An open card no run waits on is visited too: it is withdrawn unless a turn still gates on it.
      for (const open of openBaseRedCards(db)) cards.set(`${open.projectId}\0${open.branch}`, open);
      for (const { projectId, branch } of cards.values())
        await card(projectId, branch).catch((error: unknown) => {
          deps.logger.warn({ projectId, branch, err: String(error) }, 'held runs not resumed');
        });
    },
  };
}
