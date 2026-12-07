/**
 * The repeats a title alone shows, with no model call, so a lane's reworded ask is caught while the judge
 * is off or unsure.
 */
import type { ProjectId, TaskId } from '@10db/contracts';
import {
  findOpenProposalCard,
  getProposal,
  openTaskCandidates,
  proposalSourceTask,
  waitingProposalCandidates,
  type DbReader,
} from '@10db/db';
import { joinedProposalIds } from '../inbox';
import type { ProposalRepeat } from './proposal-match';
import { wordOverlap } from './word-overlap';

/** The share of title words that makes an ask a rewording of what the same task already asked for. */
const OWN_WORK_TITLE = 0.65;
/** The share that makes it the same ask as work another task or lane named: all but word endings and order. */
const SAME_TITLE = 0.9;

/** Added to what a lane is told about a title match, which can be wrong. */
export const DIFFERENT_WORK_NOTE =
  'If yours is different work, propose it with a title that says what differs.';

/** The candidate whose title overlaps most, among those that reach the share asked of them. */
function closest<T>(scored: readonly { value: T; score: number; floor: number }[]): T | null {
  const [best] = scored.filter((s) => s.score >= s.floor).sort((a, b) => b.score - a.score);
  return best?.value ?? null;
}

/**
 * The open task or waiting proposal whose title shows a lane's new task repeats it, or null. What the
 * lane's own task already asked for (its waiting cards, and the open tasks filed for it) matches a
 * rewording; anything else matches only a near-identical title. A task is answered before a waiting
 * proposal, since a lane can wait on it. A prerequisite joins no other lane's card, which names no task.
 */
export function findTitleRepeat(
  db: DbReader,
  input: {
    readonly projectId: ProjectId;
    /** The proposing lane's task, which its proposal is never a repeat of. */
    readonly ownTaskId: TaskId;
    readonly title: string;
    readonly prerequisite: boolean;
  },
): ProposalRepeat | null {
  const filedForOwn = `(${input.ownTaskId})`;
  const task = closest(
    openTaskCandidates(db, input.projectId)
      .filter((t) => t.id !== input.ownTaskId)
      .map((t) => ({
        value: t.id,
        score: wordOverlap(input.title, t.title),
        floor: (t.description.split('\n', 1)[0] ?? '').includes(filedForOwn)
          ? OWN_WORK_TITLE
          : SAME_TITLE,
      })),
  );
  if (task !== null) return { kind: 'task', taskId: task, callId: null };
  const proposal = closest(
    waitingProposalCandidates(db, input.projectId).flatMap((p) => {
      // A card speaks for its own proposal and for those joined to it, under each one's title.
      const joined = joinedProposalIds(findOpenProposalCard(db, p.id)?.detail ?? null);
      const asks = [p, ...joined.map((id) => getProposal(db, id))];
      const own = asks.some((a) => proposalSourceTask(db, a.id)?.id === input.ownTaskId);
      if (!own && input.prerequisite) return [];
      return [
        {
          value: p.id,
          score: Math.max(...asks.map((a) => wordOverlap(input.title, a.title))),
          floor: own ? OWN_WORK_TITLE : SAME_TITLE,
        },
      ];
    }),
  );
  return proposal === null ? null : { kind: 'proposal', proposalId: proposal, callId: null };
}
