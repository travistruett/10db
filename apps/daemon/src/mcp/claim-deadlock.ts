import {
  ClaimKind,
  InboxAnswerRefused,
  InboxKind,
  isTerminal,
  type InboxAnswer,
  type InboxItemDto,
  type InboxItemId,
  type InboxOption,
  visibleLine,
  WorkstreamId,
} from '@10db/contracts';
import { activeClaims, getWorkstreamRow, releaseClaim, type Json } from '@10db/db';
import { laneBranchOf } from '../delivery';
import { z } from 'zod';
import type { StateStore } from '../events';
import { lastParts, withdrawCard } from '../inbox';
import type { Logger } from '../log';
import type { ClaimWaits } from './claim-wait';

/** Where a deadlock card keeps what each of its answers does. */
export const DEADLOCK_DETAIL = 'deadlock';

/** The title of a claim deadlock card: the claim and the tasks are in its sentence and body. */
export const DEADLOCK_TITLE = 'Two tasks wait on each other. Which goes first?';

const DeadlockChoice = z.object({
  label: z.string(),
  action: z.enum(['yield', 'cancel']),
  workstreamId: WorkstreamId,
  /** The claims a yield gives up; a cancel frees everything the task holds. */
  claims: z.array(z.object({ kind: z.enum(ClaimKind), name: z.string() })),
});
type DeadlockChoice = z.infer<typeof DeadlockChoice>;

const DeadlockDetail = z.object({ choices: z.array(DeadlockChoice) });
/** The two tasks of a deadlock: the asker, and the holder of the claim it waits for. */
const DeadlockPair = z.object({ heldBy: WorkstreamId, asker: WorkstreamId });

export interface DeadlockTask {
  readonly workstreamId: WorkstreamId;
  readonly title: string;
  /** What this task gives up when it yields: the claims it holds that the others wait for. */
  readonly yields: readonly { readonly kind: ClaimKind; readonly name: string }[];
}

const WAITS = ' Waits';
const CANCEL = 'Cancel ';

/** What a task holds, in words: the "api" area, the "migrations" hazard, the web/src folder. */
export function claimWords(
  claims: readonly { readonly kind: ClaimKind; readonly name: string }[],
): string {
  const one = (c: { readonly kind: ClaimKind; readonly name: string }): string => {
    switch (c.kind) {
      case ClaimKind.Area:
        return `the "${visibleLine(c.name)}" area`;
      case ClaimKind.Hazard:
        return `the "${visibleLine(c.name)}" hazard`;
      case ClaimKind.Folder:
        return `the ${visibleLine(lastParts(c.name))} folder`;
    }
  };
  const words = claims.map(one);
  return words.length <= 1
    ? (words[0] ?? 'nothing')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;
}

/** The letter a deadlock card gives the task at `index`: A, B, C, and a number past Z. */
export function taskLetter(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : `Task ${String(index + 1)}`;
}

/**
 * The answers a claim deadlock card offers, and what the daemon does for each: every task in the
 * deadlock can wait (it yields its claim, so the other gets it) or be cancelled (which frees all it
 * holds). Tasks are lettered A, B, C in the order given, so a label stays short whatever the titles
 * are; the card names each task whole above the answers.
 */
export function deadlockAnswers(tasks: readonly DeadlockTask[]): {
  readonly options: InboxOption[];
  readonly detail: Record<string, Json>;
} {
  // The card names each task whole above its answers, by its letter; a line says only the letter.
  const letter = (t: DeadlockTask): string => taskLetter(tasks.indexOf(t));
  const others = tasks.length > 2 ? 'the other tasks' : 'the other task';
  const choices: { choice: DeadlockChoice; description: string }[] = [];
  // A task with nothing to give up (the waits changed since the deadlock was found) gets no yield:
  // choosing it would release nothing.
  for (const t of tasks.filter((o) => o.yields.length > 0)) {
    choices.push({
      choice: {
        label: `${taskLetter(tasks.indexOf(t))}${WAITS}`,
        action: 'yield',
        workstreamId: t.workstreamId,
        claims: [...t.yields],
      },
      description: `Task ${letter(t)} lets ${others} have ${claimWords(t.yields)} and waits, then asks for ${t.yields.length === 1 ? 'it' : 'them'} again before it edits there. Its uncommitted edits stay as they are.`,
    });
  }
  for (const t of tasks)
    choices.push({
      choice: {
        label: `${CANCEL}${taskLetter(tasks.indexOf(t))}`,
        action: 'cancel',
        workstreamId: t.workstreamId,
        claims: [],
      },
      description: `Stops task ${letter(t)}, so ${others} go${tasks.length > 2 ? '' : 'es'} on. Its uncommitted edits stay in its folder as they are.`,
    });
  return {
    options: choices.map(({ choice, description }) => ({ label: choice.label, description })),
    detail: { [DEADLOCK_DETAIL]: { choices: choices.map((c) => c.choice) } },
  };
}

function refuseEnded(deps: { readonly state: StateStore }, inboxId: InboxItemId): never {
  deps.state.write((ctx) => {
    withdrawCard(ctx, inboxId);
  });
  throw new InboxAnswerRefused(
    'This claim deadlock has already ended: neither task waits on it any more, so nothing was changed. The card was withdrawn.',
  );
}

/**
 * Acts on the builder's answer to a claim deadlock card, before the card records it. A yield releases
 * the claims the card named for that task and ends its wait with a refusal naming them, so its agent
 * learns it lost them before it edits there again; the other task's wait, which waits on the card,
 * then takes the claim. A cancel ends the task unless it already ended. An answer to a card no wait
 * waits on any more is refused, and the card withdrawn: its deadlock ended. Any other card, and any other
 * answer, is left alone.
 */
export function createClaimDeadlockAnswers(deps: {
  readonly state: StateStore;
  /** Ends the workstream's session (if any) and marks it cancelled, as a cancel from the Board does. */
  cancel(id: WorkstreamId): Promise<void>;
  /** The MCP handler's claim waits, which end the yielding task's wait and tell its agent. */
  readonly waits: ClaimWaits;
  readonly log: Logger;
}): (item: InboxItemDto, answer: InboxAnswer) => void {
  return (item, answer) => {
    if (item.kind !== InboxKind.Flag) return;
    const detail = DeadlockDetail.safeParse(item.detail?.[DEADLOCK_DETAIL]);
    if (!detail.success) return;
    const choice = detail.data.choices.find((c) => c.label === answer.choice);
    if (!choice) return;
    const id = choice.workstreamId;
    // The waits that raised the card ended (a session stopped, or the daemon restarted), so the
    // deadlock it asks about is gone: a yield would free nothing and a cancel would end a task for
    // nothing. The card goes, and the builder is told the answer was not applied.
    if (!deps.waits.awaitsCard(item.id)) refuseEnded(deps, item.id);
    if (choice.action === 'yield') {
      // A task that already ended has nothing to give up, and its terminal event has passed, so
      // nothing would ever drop the yield: it would outlive the daemon's run and answer a retry.
      if (isTerminal(getWorkstreamRow(deps.state.db, id).state)) return;
      // The task is told through its wait, so a claim is released only from a task that waits: one
      // that does not is in no deadlock, and losing a claim untold would let two tasks edit one area.
      // A lane run's yield is settled by its wait, which looks at its files first: with work in the folder
      // the claims stay until the run has handed off and been parked. The task that wants them is the
      // asker, or for the asker's own yield the holder.
      const pair = DeadlockPair.safeParse(item.detail);
      const other = !pair.success
        ? null
        : id === pair.data.asker
          ? pair.data.heldBy
          : pair.data.asker;
      const settles = other !== null && laneBranchOf(getWorkstreamRow(deps.state.db, id)) !== null;
      if (
        !deps.waits.yielded(id, {
          claims: choice.claims,
          inboxId: item.id,
          to: null,
          queued: false,
          ...(settles ? { settle: { other } } : {}),
        })
      )
        refuseEnded(deps, item.id);
      if (settles) return;
      deps.state.write((ctx) => {
        for (const claim of activeClaims(ctx.tx, id))
          if (choice.claims.some((c) => c.kind === claim.kind && c.name === claim.name))
            releaseClaim(ctx, claim.id);
      });
      return;
    }
    if (isTerminal(getWorkstreamRow(deps.state.db, id).state)) return;
    deps.waits.cancelled(id);
    deps.cancel(id).catch((error: unknown) => {
      deps.log.error(
        { err: error, workstreamId: id },
        'could not cancel a task in a claim deadlock',
      );
    });
  };
}
