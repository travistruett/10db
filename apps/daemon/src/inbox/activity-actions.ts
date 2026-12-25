import {
  Answerer,
  ConflictError,
  NoticeDecider,
  NotFoundError,
  decidingRule,
  type AccountId,
  type DecisionRule,
  type NoticeDecision,
  type NoticePostedData,
  type ProjectId,
  type TaskId,
  type UndoAction,
  type WorkstreamId,
} from '@10db/contracts';
import {
  clearRuleMarks,
  getPostedNotice,
  isRuleAsking,
  markRowUndone,
  recordRuleMark,
  restoreRetiredTasks,
  RULE_UNDOS_TO_ASK,
  RuleMark,
  setRuleAsking,
  undoneRows,
  type WriteContext,
} from '@10db/db';
import type { StateStore } from '../events';
import { postNotice } from './notice';
import { postRuleAsksNotice, type UndoneLine } from './rule-asks-card';
import { LASTING } from './agent-changes';

/** What the builder does to an Activity row that reports a decision 10db made for them. */
export interface ActivityActions {
  /**
   * Takes the row's decision back where it can be: a `NotFoundError` for a row that is no decision, a
   * `ConflictError` for one that can't be undone or was already undone. The row's rule then stays as it
   * was; Undo undoes one move, Ask Me Next Time changes the rule. A move that fails marks nothing.
   */
  undo(seq: number, by?: Answerer): Promise<void>;
  /**
   * Sets the row's rule to ask (or back to deciding) in the row's project, so the rule's next
   * occurrence is a card. A `NotFoundError` for a row that is no decision of a project.
   */
  askNextTime(seq: number, asking: boolean): void;
}

/** A decision's row, as the builder acts on it. */
interface DecidedRow {
  readonly data: NoticePostedData;
  readonly decision: NoticeDecision;
}

/** Performs each kind of undoable move; the daemon wires the ones it owns. */
export interface UndoMoves {
  moveProject(projectId: ProjectId, accountId: AccountId): void;
  /** Forgets the deadlock record of the pair, leaving every claim where it is. */
  forgetClaimDeadlock(a: WorkstreamId, b: WorkstreamId): void;
  /** Cancels the repair task 10db started for a project's picture sign-in. */
  cancelSignInRepair(projectId: ProjectId, taskId: TaskId): Promise<void>;
  /** Makes a removed hand-made worktree again; a `ConflictError` when its path or branch is not as it was. */
  restoreWorktree(action: Extract<UndoAction, { kind: 'restore_worktree' }>): Promise<void>;
  /** Puts a project's settings back; a `ConflictError` naming those that changed since the agent set them. */
  restoreProjectFields(
    action: Extract<UndoAction, { kind: 'restore_project_fields' }>,
    by: Answerer,
  ): Promise<void>;
}

export function createActivityActions(deps: {
  readonly state: StateStore;
  readonly moves: UndoMoves;
}): ActivityActions {
  const db = deps.state.db;

  function decidedRow(seq: number): DecidedRow {
    const notice = getPostedNotice(db, seq);
    if (notice?.data.decision === undefined) {
      throw new NotFoundError('Activity decision', String(seq));
    }
    return { data: notice.data, decision: notice.data.decision };
  }

  /** The rule's newest undone decisions in the project, oldest first: what its notice lists. */
  function lastUndone(ctx: WriteContext, projectId: ProjectId, rule: DecisionRule): UndoneLine[] {
    const found: UndoneLine[] = [];
    for (const seq of [...undoneRows(ctx.tx)].reverse()) {
      const notice = getPostedNotice(ctx.tx, seq);
      if (notice?.data.projectId !== projectId || decidingRule(notice.data.decision) !== rule)
        continue;
      found.unshift({ line: notice.data.line, at: notice.at });
      if (found.length === RULE_UNDOS_TO_ASK) break;
    }
    return found;
  }

  /**
   * Records an undo of the rule in the project. The undo that reaches `RULE_UNDOS_TO_ASK` inside the window
   * sets the rule to ask there and posts a notice, in the undo's own write; a rule already asking posts none.
   */
  function countUndo(ctx: WriteContext, projectId: ProjectId, rule: DecisionRule): void {
    const undone = recordRuleMark(ctx, projectId, rule, RuleMark.Undone);
    if (undone < RULE_UNDOS_TO_ASK || isRuleAsking(ctx.tx, projectId, rule)) return;
    setRuleAsking(ctx, projectId, rule, true);
    postRuleAsksNotice(ctx, { projectId, rule, undone: lastUndone(ctx, projectId, rule) });
  }

  /** Each kind of `UndoAction` is one move; a move that fails throws and the row stays as it was. */
  async function perform(action: UndoAction, by: Answerer): Promise<void> {
    switch (action.kind) {
      case 'move_project':
        deps.moves.moveProject(action.projectId, action.accountId);
        return;
      case 'forget_claim_deadlock':
        deps.moves.forgetClaimDeadlock(action.a, action.b);
        return;
      case 'cancel_sign_in_repair':
        await deps.moves.cancelSignInRepair(action.projectId, action.taskId);
        return;
      case 'restore_worktree':
        await deps.moves.restoreWorktree(action);
        return;
      case 'restore_tasks':
        deps.state.write((ctx) => {
          if (restoreRetiredTasks(ctx, action.projectId, action.taskIds).length === 0)
            throw new ConflictError('None of these tasks is removed any more');
        });
        return;
      case 'restore_project_fields':
        await deps.moves.restoreProjectFields(action, by);
        return;
    }
  }

  return {
    async undo(seq, by = Answerer.Builder) {
      const { data, decision } = decidedRow(seq);
      const what = decision.by === NoticeDecider.Agent ? 'change' : 'decision';
      const byAgent = by === Answerer.Agent;
      if (decision.undo.state === 'final') {
        throw new ConflictError(`This ${what} can't be undone now: ${decision.undo.reason}`);
      }
      if (undoneRows(db).has(seq)) throw new ConflictError(`This ${what} was already undone`);
      await perform(decision.undo.action, by);
      deps.state.write((ctx) => {
        markRowUndone(ctx, seq);
        postNotice(ctx, {
          projectId: data.projectId,
          taskId: data.taskId,
          key: `undo:${String(seq)}`,
          tone: 'info',
          line: `${byAgent ? 'Undone by an agent' : 'Undone'}: ${data.line}`,
          body: `${byAgent ? 'An agent' : 'You'} undid this ${what} from Activity.\n\n${data.body}`.trimEnd(),
          ...(byAgent
            ? { decision: { by: NoticeDecider.Agent, client: null, undo: LASTING } }
            : {}),
        });
        // A rule asks per project: an app's row has none, so it counts toward nothing.
        const rule = decidingRule(decision);
        if (data.projectId !== null && rule !== null) countUndo(ctx, data.projectId, rule);
      });
    },
    askNextTime(seq, asking) {
      const { data, decision } = decidedRow(seq);
      const { projectId } = data;
      const rule = decidingRule(decision);
      if (projectId === null || rule === null) {
        throw new NotFoundError('Activity decision of a project', String(seq));
      }
      if (isRuleAsking(db, projectId, rule) === asking) return;
      deps.state.write((ctx) => {
        setRuleAsking(ctx, projectId, rule, asking);
        // Deciding again counts the undos afresh, as a rule that never asked does.
        if (!asking) clearRuleMarks(ctx, projectId, rule, RuleMark.Undone);
      });
    },
  };
}
