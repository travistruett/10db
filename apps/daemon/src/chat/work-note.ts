import { FirstChangeKind, WorkPlace } from '@10db/contracts';
import type { ChatRow } from '@10db/db';
import { WAITING_FOR_CHOICE } from './confinement';

/** What a session on its own branch is told at every start, built from its row so a restart keeps it. */
export function workNote(
  chat: {
    readonly worktreePath: string | null;
    readonly branch: string | null;
    readonly baseHead: string | null;
  },
  checkout: string,
  moved: boolean,
): string | null {
  if (chat.worktreePath === null || chat.branch === null) return null;
  const base = chat.baseHead === null ? '' : `, made from ${chat.baseHead.slice(0, 7)}`;
  const lines = [
    `You work in ${chat.worktreePath} on the branch ${chat.branch}${base}. The builder's checkout at ${checkout} is off limits.`,
  ];
  // Said once, from memory: a restart before the next turn drops it, and the standing note above stays.
  if (moved) lines.push('You have just moved here: read a file again before you edit it.');
  return lines.join(' ');
}

/**
 * What a nested session is told as it starts from its parent's conversation. A copy taken while the parent is in
 * the middle of a turn ends in calls with no answer, which an agent left to guess reads as the builder stopping it
 * and goes on with, so the note says whose work that is.
 */
export function nestedNote(
  parent: Pick<ChatRow, 'workPlace' | 'branch'> & {
    readonly title: string;
    readonly plan: boolean;
  },
  start: { readonly copy: boolean; readonly files: readonly string[] },
): string {
  const lines = [
    start.copy
      ? `You are a new session, split off from the session "${parent.title}". The conversation before this message is a copy of its conversation up to now, so you know what it knows.`
      : `You are a new session, split off from the session "${parent.title}". What was said there so far is below.`,
    'It carries on without you, and nothing said from here on reaches the other. If its last turn looks unfinished or interrupted, it is still working on it: nobody stopped you, and that work is its own. Do only what the builder asks of you now.',
    'What it was allowed to do is not passed on: whether you may edit, and where, is settled by your own calls.',
  ];
  if (parent.workPlace === WorkPlace.Branch && parent.branch !== null)
    lines.push(
      `It works on the branch ${parent.branch} in a folder of its own, so its changes are not in the files you read. What it committed you can read with git (git show ${parent.branch}:<path>); what it has not committed you cannot see.`,
    );
  else if (parent.workPlace === WorkPlace.Here)
    lines.push(
      'It works in the same checkout you read, so its changes are in your files and may still move.',
    );
  if (parent.plan) lines.push('Its plan stays with it: you have none, and cannot change it.');
  const text = lines.join(' ');
  return start.files.length === 0
    ? text
    : [text, 'The files the builder gave it, copied for you:', ...start.files].join('\n');
}

/** The builder's answer: the place and the branch it works on. */
export type CarriedOn =
  | {
      readonly place: 'here';
      readonly branch: string | null;
      /** How far the checkout is behind its base on origin, in words; empty when it is not. */
      readonly lag: string;
    }
  | {
      readonly place: 'branch';
      readonly branch: string | null;
      /** Where the branch starts, in words that follow "from". */
      readonly from: string;
      /** The files whose refused edits 10db made on the branch, and those left to the agent. */
      readonly made?: readonly string[];
      readonly left?: readonly string[];
      /** Whether the daemon stopped while it made them, so a file left to the agent may hold its change already. */
      readonly unsure?: boolean;
    };

/** What the session's refused calls were: an edit, a command outside the sandbox, or both. */
export interface Refused {
  readonly edit: boolean;
  readonly command: boolean;
}

/** The refused kinds from what the session recorded: a command and an edit among its asks counts as both. */
export function refusedOf(askedFor: FirstChangeKind, both: boolean): Refused {
  if (both) return { edit: true, command: true };
  return askedFor === FirstChangeKind.Command
    ? { edit: false, command: true }
    : { edit: true, command: false };
}

const OUTSIDE_ON_BRANCH =
  'A command cannot run outside the sandbox on a branch: run it inside your sandbox here, and if it truly needs to run outside, tell the builder, who can turn on Full access or choose Your Checkout.';

/**
 * The message that restarts a session once the builder has answered where it works. The call 10db refused to ask
 * the question was refused for that alone, and nobody interrupted the agent, so the note says so and tells it to
 * make the call again: the turn is a fresh one, and an agent left to guess reads the refusal as the builder's no.
 * A command is told to run outside the sandbox only where the checkout lets it.
 */
export function carryOnText(refused: Refused, chosen: CarriedOn): string {
  const onBranch = chosen.place === 'branch';
  const made = chosen.place === 'branch' ? (chosen.made ?? []) : [];
  const left = chosen.place === 'branch' ? (chosen.left ?? []) : [];
  const unsure = chosen.place === 'branch' && chosen.unsure === true && left.length > 0;
  const steps: string[] = [];
  // An agent told only to make its change again would make one that is already there a second time.
  if (unsure)
    steps.push(`read ${left.join(', ')} and make your change there only where it is missing`);
  // With none of its edits made by 10db, the agent is asked for the change as a whole.
  else if (made.length === 0) {
    if (refused.edit) steps.push('make the change you were making again now');
  } else if (left.length > 0) steps.push(`make your change to ${left.join(', ')} again now`);
  if (refused.command)
    steps.push(
      onBranch
        ? 'run the command you were running again now, inside your sandbox'
        : 'run the command you were running again now, outside the sandbox as before',
    );
  const redo = steps.length === 0 ? 'carry on with the request.' : `${steps.join(', and ')}.`;
  const done = unsure
    ? '10db restarted while it was making your change on the new branch, and may have made part of it.'
    : made.length === 0
      ? ''
      : `10db made your change to ${made.join(', ')} on the new branch: do not make it again, and read a file before you edit it further.`;
  const where =
    chosen.place === 'branch'
      ? `The builder chose a new branch, ${chosen.branch ?? 'of its own'}, and you now work there. It starts from ${chosen.from}. A file may differ from the one you read.`
      : `The builder chose to work here, in their checkout${chosen.branch === null ? '' : `, on ${chosen.branch}`}.${chosen.lag === '' ? '' : ` It is ${chosen.lag}: say so before your first edit, and offer to pull.`}`;
  return [
    '10db paused your turn to ask the builder where this work happens. The builder did not interrupt you.',
    `The call that was refused with "${WAITING_FOR_CHOICE}" was refused only for that.`,
    where,
    done,
    `${redo.charAt(0).toUpperCase()}${redo.slice(1)}`,
    refused.command && onBranch ? OUTSIDE_ON_BRANCH : '',
    'Do not ask the builder to repeat the request.',
  ]
    .filter((part) => part !== '')
    .join(' ');
}
