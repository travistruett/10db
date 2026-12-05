import { FirstChangeKind } from '@10db/contracts';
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
  if (moved)
    lines.push(
      'You moved here before your last change. Redo it here, and read a file again before you edit it.',
    );
  return lines.join(' ');
}

/** The builder's answer: the place and the branch it works on. */
export interface CarriedOn {
  readonly place: 'here' | 'branch';
  readonly branch: string | null;
}

/**
 * The message that restarts a session once the builder has answered where it works. The call 10db refused to ask
 * the question was refused for that alone, and nobody interrupted the agent, so the note says so and tells it to
 * make the call again: the turn is a fresh one, and an agent left to guess reads the refusal as the builder's no.
 */
export function carryOnText(askedFor: FirstChangeKind, chosen: CarriedOn): string {
  const redo =
    askedFor === FirstChangeKind.Command
      ? 'Run the command you were running again now, outside the sandbox as before.'
      : 'Make the change you were making again now.';
  const where =
    chosen.place === 'here'
      ? `The builder chose to work here, in their checkout${chosen.branch === null ? '' : `, on ${chosen.branch}`}.`
      : `The builder chose a new branch, ${chosen.branch ?? 'of its own'}, and you now work there.`;
  return [
    '10db paused your turn to ask the builder where this work happens. The builder did not interrupt you.',
    `The call that was refused with "${WAITING_FOR_CHOICE}" was refused only for that.`,
    where,
    `${redo} Do not ask the builder to repeat the request.`,
  ].join(' ');
}
