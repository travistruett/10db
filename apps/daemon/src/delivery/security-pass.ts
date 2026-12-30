import {
  Rigor,
  RIGORS,
  rigorAtLeast,
  RiskKindKey,
  StepFinding,
  StepRole,
  type BatchDto,
  type ProjectDto,
  type TaskDto,
  type WorkstreamDto,
  type WorkstreamStep,
} from '@10db/contracts';
import { getLocalCopy, getTask, type DbReader } from '@10db/db';
import { z } from 'zod';
import { securityPassPrompt } from '../briefing';
import type { Git } from '../git';
import { modelJson } from '../judge';
import { leftOut, members } from './batch-members';
import { detailOf } from './cards';
import type { DeliveryContext } from './context';
import { pullRequestBase } from './guardrail-hold';
import { cutIn, readWhole } from './review-left';
import { askReview, REVIEW_DIFF_BYTES, type ReviewDeps } from './review-question';
import type { SecurityFinding } from './security-fix-text';
import { clearSecurityPass, readSecurityPass } from './security-pass-record';

// The one security review a batch gets, over its whole change, before anything of it is pushed or landed.
// It is asked on the project's own account, so every account kind gets the same review.

/** Where a project keeps what its security reviews are judged against. */
const GUIDANCE_PATH = '.claude/claude-security-guidance.md';
const GUIDANCE_MAX_BYTES = 64 * 1024;

/** How many questions one batch's diff may take, each of `REVIEW_DIFF_BYTES`. */
const MAX_QUESTIONS = 4;

/** How many times a question is asked before the ship stops for want of an answer. */
const TRIES = 2;

/** How many times the whole batch is asked about when its branch moves under the question. */
const MAX_READS = 3;

const KINDS: readonly string[] = [RiskKindKey.Security, RiskKindKey.Auth];

/** The security review of a batch could not be done, or what it found could not be sent to be fixed. */
export class SecurityPassError extends Error {
  override readonly name = 'SecurityPassError';
}

/** The class as findings are grouped by; null for a name that can't be made one. */
function classKey(name: string | null | undefined): string | null {
  const key = (name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return StepFinding.shape.class.safeParse(key).data ?? null;
}

const Reply = z.object({
  findings: z.array(
    z.object({
      class: z.string().nullish().transform(classKey),
      location: z
        .string()
        .nullish()
        .transform((at) => at ?? null),
      text: z.string().min(1),
      blocking: z.boolean(),
    }),
  ),
});

export interface SecurityPass {
  /** The batch's tip it read. */
  readonly sha: string;
  readonly findings: readonly SecurityFinding[];
  /** Files the questions had no room for, and files read only as far as one question goes. */
  readonly unread: readonly string[];
  readonly partial: readonly string[];
}

const callsForReview = (task: TaskDto): boolean =>
  task.kinds.some((kind) => KINDS.includes(kind.key)) ||
  rigorAtLeast(task.effectiveRigor, Rigor.Careful);

/** The model and effort the pass runs on: the strongest calling run's Review step, else its Implement step. */
function stepOf(
  calling: readonly { readonly run: WorkstreamDto; readonly task: TaskDto }[],
): WorkstreamStep {
  const [strongest] = calling.toSorted(
    (a, b) => RIGORS.indexOf(b.task.effectiveRigor) - RIGORS.indexOf(a.task.effectiveRigor),
  );
  const steps = strongest?.run.steps ?? [];
  const step =
    steps.find((s) => s.role === StepRole.Review) ??
    steps.find((s) => s.role === StepRole.Implement);
  if (step === undefined)
    throw new SecurityPassError(
      'No task that calls for the review has a step to take its model from',
    );
  return step;
}

/** The batch's change in as many questions as it takes, and what they leave out. */
async function readChange(
  git: Git,
  checkout: string,
  base: string,
  head: string,
): Promise<{ readonly diffs: readonly string[] } & Pick<SecurityPass, 'unread' | 'partial'>> {
  const diffs: string[] = [];
  const partial: string[] = [];
  const read = new Set<string>();
  let unread: string[] = [];
  while (diffs.length < MAX_QUESTIONS) {
    const part = await git.diffSince(checkout, base, head, REVIEW_DIFF_BYTES, {
      except: [...read],
    });
    if (part.files.length === 0) break;
    diffs.push(part.diff);
    const whole = readWhole(part);
    for (const path of whole) read.add(path);
    // A file longer than one question is read as far as it goes, so the next question moves on.
    const cut = whole.length === 0 ? cutIn(part) : null;
    if (cut !== null) {
      read.add(cut);
      partial.push(cut);
    }
    unread = part.files.map((file) => file.path).filter((path) => !read.has(path));
    if (!part.truncated || (whole.length === 0 && cut === null)) break;
  }
  return { diffs, unread, partial };
}

/**
 * Reviews the batch's whole change for security, when one of its tasks calls for it (the security or auth
 * kind, or Careful or Critical rigor) and no pass has covered that task. Null when nothing calls for one.
 * Throws when it could not be answered, so a batch never ships for want of an answer; nothing is recorded
 * here. A batch whose recorded fix was left out throws once and forgets its pass, so Retry asks again.
 */
export async function runSecurityPass(
  deps: Pick<DeliveryContext, 'state' | 'git' | 'logger'> & { readonly review: ReviewDeps },
  input: {
    readonly batch: BatchDto;
    readonly project: ProjectDto;
    readonly checkout: string;
    readonly signal: AbortSignal;
  },
): Promise<SecurityPass | null> {
  const { batch, project, checkout, signal } = input;
  const db: DbReader = deps.state.db;
  // A CI fix goes to a pull request whose batch had its pass, and a Workbench pass has a review of its own.
  if (batch.ciFixHead !== null || batch.passId != null || batch.branch === null) return null;
  const { branch } = batch;
  const all = members(db, batch.id);
  const record = readSecurityPass(db, batch.id);
  if (record !== null && record.fixTaskId !== null) {
    const fix = all.find((run) => run.taskId === record.fixTaskId);
    if (fix === undefined || leftOut(fix)) {
      deps.state.write((w) => {
        clearSecurityPass(w, batch.id);
      });
      throw new SecurityPassError(
        `The task that fixes what the security review found is not in this work: "${getTask(db, record.fixTaskId).title}". Retry reviews the work again.`,
      );
    }
  }
  const covered = new Set(record?.taskIds);
  const staying = all
    .filter((run) => !leftOut(run))
    .map((run) => ({ run, task: getTask(db, run.taskId) }));
  const calling = staying.filter(({ task }) => !covered.has(task.id) && callsForReview(task));
  if (calling.length === 0) return null;
  const step = stepOf(calling);

  const ask = async (prompt: string): Promise<SecurityFinding[]> => {
    let why = '';
    for (let tried = 0; tried < TRIES; tried++) {
      signal.throwIfAborted();
      try {
        const answer = await askReview(deps.review, project, step, { prompt, signal });
        const reply = Reply.safeParse(modelJson(answer));
        if (reply.success) return reply.data.findings;
        why = 'its answer could not be read';
      } catch (error) {
        why = detailOf(error);
      }
      deps.logger.warn({ batchId: batch.id, model: step.model, why }, 'security review unanswered');
    }
    throw new SecurityPassError(
      `The security review of this work got no answer from ${step.model} after ${String(TRIES)} tries: ${why}`,
    );
  };

  /** The project's guidance as the base has it: the batch under review can't rewrite what judges it. */
  const guidanceAt = async (base: string): Promise<string | null> => {
    const found = await deps.git.fileAt(checkout, base, GUIDANCE_PATH, GUIDANCE_MAX_BYTES);
    if (found.kind === 'file') return found.text;
    if (found.kind !== 'missing')
      deps.logger.warn({ batchId: batch.id, found: found.kind }, 'security guidance not read');
    return null;
  };

  for (let round = 0; round < MAX_READS; round++) {
    const head = await deps.git.branchTip(checkout, branch);
    if (head === null) throw new SecurityPassError(`The branch ${branch} is gone`);
    const copy = getLocalCopy(db, batch.id);
    const base =
      copy === null ? await pullRequestBase(deps.git, checkout, batch, head) : copy.baseTip;
    if (base === null) throw new SecurityPassError(`Where ${branch} starts could not be read`);
    const guidance = await guidanceAt(base);
    const { diffs, unread, partial } = await readChange(deps.git, checkout, base, head);
    const findings: SecurityFinding[] = [];
    for (const [i, diff] of diffs.entries())
      findings.push(
        ...(await ask(
          securityPassPrompt({
            tasks: staying.map(({ task }) => task.title),
            guidance,
            diff,
            part: i + 1,
            parts: diffs.length,
          }),
        )),
      );
    if ((await deps.git.branchTip(checkout, branch)) === head)
      return { sha: head, findings, unread, partial };
  }
  throw new SecurityPassError(`${branch} kept moving while its security review ran`);
}
