import type { EvidenceId, HandoffDto, NextAction, TaskMessageId } from '@10db/contracts';

/**
 * After a crash: resume the provider session once; if resuming already failed, start fresh from the
 * last handoff. A gate failure is builder input the next session must still see, so it survives the
 * crash, retried until the recovery limit fails the workstream. An answer survives only a crash before
 * its session started: once a session has started, the runner has replaced the `answer` action, so the
 * answer and a one-time permission reach exactly one session. Uncommitted changes survive the same way:
 * the step still has to commit them. A builder's message survives until a turn takes it: a fresh session
 * that crashed is resumed once, and a resumed one that crashed gives way to a fresh session from the
 * thread's digest (Workbench spec §6.3).
 */
export function nextActionAfterCrash(
  previous: NextAction,
  providerSessionId: string | null,
  latest: HandoffDto | null,
): NextAction {
  const fresh: NextAction = latest
    ? { kind: 'continue_from_handoff', handoffId: latest.id }
    : { kind: 'start' };
  switch (previous.kind) {
    case 'verify':
    case 'uncommitted':
    case 'merge':
    case 'builder_review':
    case 'base_red':
    case 'plan_approval':
    case 'pass_review':
    case 'held':
      return previous;
    case 'fix':
    case 'revise':
      // A resumed fix that crashed starts a fresh session; one that was fresh already stays as it is.
      return { ...previous, providerSessionId: null };
    case 'answer':
      return { ...previous, providerSessionId: providerSessionId ?? previous.providerSessionId };
    case 'feedback':
      return {
        ...previous,
        providerSessionId: previous.providerSessionId === null ? providerSessionId : null,
      };
    case 'resume':
      return fresh;
    case 'start':
    case 'continue_from_handoff':
      return providerSessionId
        ? { kind: 'resume', providerSessionId, reason: 'the session crashed' }
        : fresh;
  }
}

/**
 * Before a session on the project's pair, when the conversation the lane would resume ran on another
 * account or another harness: a harness keeps a conversation in its own folder under the account's
 * directory and no other can read it, so the lane starts fresh as after a failed resume, from the step's
 * latest handoff. The builder's answer and message
 * still reach the fresh session, and so does a gate failure the lane was fixing.
 */
export function nextActionOnAnotherAccount(
  previous: NextAction,
  latest: HandoffDto | null,
  failedGate: EvidenceId | null,
): NextAction {
  switch (previous.kind) {
    case 'answer':
    case 'feedback':
    case 'revise':
    case 'fix':
      return { ...previous, providerSessionId: null };
    case 'resume':
      return failedGate
        ? { kind: 'fix', evidenceId: failedGate, providerSessionId: null }
        : nextActionAfterCrash(previous, null, latest);
    case 'start':
    case 'continue_from_handoff':
    case 'uncommitted':
    case 'merge':
    case 'verify':
    case 'builder_review':
    case 'base_red':
    case 'plan_approval':
    case 'pass_review':
    case 'held':
      return previous;
  }
}

/**
 * The next action once a session has ended with a builder message handed to it and never taken by a
 * turn: `messageId`, the oldest such, or null when there is none (Workbench spec §6.3). The message
 * starts the next session, resuming the conversation the action would resume, else fresh from the
 * thread's digest. A `feedback` keeps the message it was started for, and an action that brings its
 * own builder input or verification keeps it: every session start hands the session the other
 * messages no turn took, after its prompt. A Ready page of a pass names no conversation of its own,
 * so it resumes `ended`, the provider session that just ended, else starts fresh.
 */
export function withUndelivered(
  next: NextAction,
  messageId: TaskMessageId | null,
  ended?: string | null,
): NextAction {
  if (messageId === null) return next;
  switch (next.kind) {
    case 'feedback':
      return next;
    case 'resume':
      return { kind: 'feedback', messageId, providerSessionId: next.providerSessionId };
    case 'start':
    case 'continue_from_handoff':
      return { kind: 'feedback', messageId, providerSessionId: null };
    case 'pass_review':
      return { kind: 'feedback', messageId, providerSessionId: ended ?? null };
    case 'answer':
    case 'fix':
    case 'uncommitted':
    case 'merge':
    case 'verify':
    case 'revise':
    case 'builder_review':
    case 'base_red':
    case 'plan_approval':
    case 'held':
      return next;
  }
}

/**
 * The next action once a session stopped for its account (a usage pause, a hold), where `stopped`
 * resumes that session or starts fresh: a `feedback` the session was started for keeps its message,
 * resuming the session `stopped` names, else the one it would have resumed.
 */
export function keepingFeedback(previous: NextAction, stopped: NextAction): NextAction {
  if (previous.kind !== 'feedback') return stopped;
  return {
    ...previous,
    providerSessionId: resumedSessionOf(stopped) ?? previous.providerSessionId,
  };
}

/** The provider session the action resumes, or null for one that starts a fresh session. */
export function resumedSessionOf(action: NextAction): string | null {
  switch (action.kind) {
    case 'resume':
    case 'answer':
    case 'feedback':
    case 'revise':
    case 'fix':
    case 'held':
      return action.providerSessionId;
    case 'start':
    case 'continue_from_handoff':
    case 'uncommitted':
    case 'merge':
    case 'verify':
    case 'builder_review':
    case 'base_red':
    case 'plan_approval':
    case 'pass_review':
      return null;
  }
}

/**
 * The verify a run restarts into: the action it had when that was already a verify, so a turn at the
 * gate granted to it while the base branch is red (`baseRed`) is kept, else a bare verify.
 */
export function keepingVerify(previous: NextAction): NextAction {
  return previous.kind === 'verify' ? previous : { kind: 'verify' };
}
