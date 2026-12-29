import { ChatGitStep, WorkPlace, type ChatWorkStateDto, counted } from '@10db/contracts';

export interface SessionMetaInput {
  readonly projectName: string;
  /** Where the session works; null while it only reads. */
  readonly place: WorkPlace | null;
  /** The branch it is moving to, from the chat row, while the move runs. */
  readonly movingTo: string | null;
  /** What the daemon read from the session's root; absent until read. */
  readonly state: ChatWorkStateDto | undefined;
  /** The branch the project's folder has out, which a session that only reads reads. */
  readonly checkoutBranch: string | null;
  /** When the session went to the builder's terminal, as the builder reads it ("09:41"); null otherwise. */
  readonly terminalSince: string | null;
  readonly inTerminal: boolean;
}

/** A pull request's checks in a few words, which the strip's whole line and the Merge button share. */
export function checksWords(checks: { passed: number; total: number; failing: number }): string {
  if (checks.failing > 0) return `${counted(checks.failing, 'check', 'checks')} failing`;
  if (checks.total > 0 && checks.passed < checks.total)
    return `checks ${String(checks.passed)} of ${String(checks.total)}`;
  return 'checks passing';
}

/** Where the change has got to, for what the step button beside it doesn't say. */
export interface SessionStage {
  readonly tone: 'open' | 'conflict' | 'merged';
  readonly text: string;
  /** The pull request it speaks of. */
  readonly url: string;
}

export interface SessionPlace {
  /** The branch the session works on or reads, or what it waits for. */
  readonly where: string;
  /** `where` names a branch. */
  readonly onBranch: boolean;
  readonly stage: SessionStage | null;
  /** The whole of it in git's words, for the line's tooltip. */
  readonly whole: string;
}

function sessionStage(state: ChatWorkStateDto | undefined): SessionStage | null {
  const pr = state?.pullRequest ?? null;
  if (state === undefined || pr === null) return null;
  const { url } = pr;
  if (pr.merged) return { tone: 'merged', text: `Merged into ${baseOf(state)}`, url };
  if (pr.mergeable === false)
    return { tone: 'conflict', text: `Conflicts with ${baseOf(state)}`, url };
  return { tone: 'open', text: `#${String(pr.number)}`, url };
}

const baseOf = (state: ChatWorkStateDto): string => state.baseBranch ?? 'the base branch';

/**
 * The strip under the composer (sessions spec §6.5): the branch and where its change has got to. What comes next is
 * the button beside it and how much changed is the count, so the line leaves both out; its tooltip says it all.
 */
export function sessionPlace(input: SessionMetaInput): SessionPlace {
  const { place, state, movingTo } = input;
  const whole = sessionMeta(input);
  const waits = (where: string): SessionPlace => ({ where, onBranch: false, stage: null, whole });
  if (input.inTerminal)
    return waits(
      input.terminalSince === null
        ? 'In your terminal'
        : `In your terminal since ${input.terminalSince}`,
    );
  if (place === WorkPlace.Moving)
    return waits(movingTo === null ? 'Moving to a new branch' : `Moving to ${movingTo}`);
  if (place === WorkPlace.Choosing) return waits('Waiting for your choice');
  const branch = state?.branch ?? input.checkoutBranch ?? state?.baseBranch ?? null;
  return {
    where: branch ?? input.projectName,
    onBranch: branch !== null,
    stage: sessionStage(state),
    whole,
  };
}

/** The whole line, in git's words: the project, where the session works and where its change has got to. */
function sessionMeta(input: SessionMetaInput): string {
  const { projectName, place, state, movingTo } = input;
  const parts: string[] = projectName === '' ? [] : [projectName];
  const line = (...more: string[]): string => [...parts, ...more].join(' · ');
  if (input.inTerminal)
    return line(
      input.terminalSince === null
        ? 'in your terminal'
        : `in your terminal since ${input.terminalSince}`,
    );
  if (place === WorkPlace.Moving)
    return line(movingTo === null ? 'moving to a new branch' : `moving to ${movingTo}`);
  if (place === WorkPlace.Choosing) return line('waiting for your choice');
  if (place === null) return line();
  const where = state?.branch ?? state?.baseBranch ?? null;
  if (where !== null) parts.push(`on ${where}`);
  if (state === undefined) return line();
  const pr = state.pullRequest;
  if (pr?.merged === true) return line(`merged into ${state.baseBranch ?? 'the base branch'}`);
  // Uncommitted files on a branch are said even beside a pull request: Commit is the next step either way.
  if (state.dirtyFiles > 0 && place === WorkPlace.Branch) parts.push('not committed');
  if (pr !== null) return line(`pull request #${String(pr.number)}, ${checksWords(pr.checks)}`);
  if (state.ahead > 0)
    // A project that merges locally has no pull request for the commits to be missing from.
    return line(
      counted(state.ahead, 'commit', 'commits') +
        (state.next === ChatGitStep.MergeLocal
          ? ` not merged into ${state.baseBranch ?? 'the base branch'}`
          : ' not in a pull request'),
    );
  if (state.dirtyFiles === 0 && place === WorkPlace.Branch && state.baseBranch !== null)
    // A branch that has been merged looks like one that was just cut, so it says where it stands.
    return line(`nothing ahead of ${state.baseBranch}`);
  return line();
}
