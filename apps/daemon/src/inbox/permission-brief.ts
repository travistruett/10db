import { clipText, visibleLine, type CardBrief } from '@10db/contracts';

// What a permission broker's card opens with. The broker's call waits on its card, so these words differ from
// `request_read`'s, whose session is answered at once (`read-request.ts`).

/** What leaving a permission card open does, which depends on what waits on it. */
export const WhenLeft = {
  /** A lane's call: the session waits, then its task parks on the card. */
  Parks: 'parks',
  /** The card is withdrawn once its call stops waiting. */
  ClosesWithCall: 'closes_with_call',
  /** The call was refused at once, so nothing waits. */
  HoldsNothing: 'holds_nothing',
  /** Nothing waits, and the card is withdrawn when its conversation's session ends. */
  ClosesWithSession: 'closes_with_session',
} as const;
export type WhenLeft = (typeof WhenLeft)[keyof typeof WhenLeft];

/** What the session asked to do. */
export type PermissionSubject =
  | {
      readonly kind: 'read';
      readonly paths: readonly [string, ...string[]];
      readonly secret: boolean;
    }
  | { readonly kind: 'edit'; readonly path: string }
  | { readonly kind: 'command' }
  /** A command that leaves something running with no end. */
  | { readonly kind: 'loop' }
  /** A command outside the sandbox. */
  | { readonly kind: 'outside' }
  | { readonly kind: 'tool'; readonly name: string }
  | { readonly kind: 'host'; readonly host: string }
  /** A pass's commit, push or merge, named by its first words, such as `git push`. */
  | { readonly kind: 'git'; readonly call: string };

/** How much of a path, host or tool name fits a sentence of the brief; the card's body holds it whole. */
const NAMED_MAX = 110;

/** A name the agent chose, as one clipped line with its hidden characters shown. */
const named = (text: string): string => clipText(visibleLine(text), NAMED_MAX);

/** The command itself is never quoted here: it is the agent's text, and the card's body shows it. */
function happenedLine(subject: PermissionSubject): string {
  switch (subject.kind) {
    case 'read': {
      const [first, ...more] = subject.paths;
      const rest = more.length === 0 ? '' : ` and ${String(more.length)} more`;
      return `The session asked to read ${named(first)}${rest}, outside what it may read without asking.`;
    }
    case 'edit':
      return `The session asked to change ${named(subject.path)}.`;
    case 'command':
      return 'The session asked to run the command below.';
    case 'loop':
      return 'The session asked to run the command below, which starts something in the background that never ends.';
    case 'outside':
      return 'The session asked to run the command below outside its sandbox.';
    case 'tool':
      return `The session asked to use ${named(subject.name)}.`;
    case 'host':
      return `A command in the session tried to reach ${named(subject.host)}, which is not on the project's network list.`;
    case 'git':
      return `The session asked to run ${named(subject.call)} as you.`;
  }
}

const JUDGED =
  'The automatic check did not allow this call by itself and left it to a person, so only you can decide.';

function yoursLine(subject: PermissionSubject, judged: boolean): string {
  switch (subject.kind) {
    case 'loop':
      return 'It keeps this Mac busy until something stops it, so it runs only if you say so.';
    case 'outside':
      return 'Outside the sandbox a command can reach your own files, so only you can allow it.';
    case 'host':
      return "Which hosts this project's sessions may reach is your list, so only you can add one.";
    case 'git':
      return 'It acts in your name with your git, so only you can allow it.';
    case 'read':
      if (subject.secret)
        return "It can reach this checkout's secret files, and what is read goes to the agent, so only you can allow it.";
      return judged
        ? JUDGED
        : "What is there may be your own files and not the project's, so only you can open it.";
    case 'edit':
      return judged
        ? JUDGED
        : 'The session may not make this change without asking, so only you can allow it.';
    case 'command':
    case 'tool':
      return judged ? JUDGED : 'No rule of yours lets this run by itself, so 10db asks you first.';
  }
}

const IF_LEFT: Readonly<Record<WhenLeft, string>> = {
  [WhenLeft.Parks]:
    'The call does not run. The session waits a while, then the task pauses with this card open, and your answer starts it again.',
  [WhenLeft.ClosesWithCall]:
    'The call does not run, and the card closes by itself when the session stops waiting.',
  [WhenLeft.HoldsNothing]: 'The host stays closed, and the session works without it.',
  [WhenLeft.ClosesWithSession]:
    'The host stays closed, and the session works without it. The card closes by itself when the session ends.',
};

/**
 * What a permission card opens with, in 10db's words. `judged` says a judge handed the call to a person. It says
 * "the session" and not an agent's name, so it is true whichever agent asks.
 */
export function permissionBrief(input: {
  readonly subject: PermissionSubject;
  readonly judged: boolean;
  readonly whenLeft: WhenLeft;
}): CardBrief {
  const { subject, judged, whenLeft } = input;
  return {
    happened: happenedLine(subject),
    yours: yoursLine(subject, judged),
    did: [
      subject.kind === 'host'
        ? 'Refused the connection; the session carries on.'
        : 'Held the call: it has not run.',
    ],
    ifLeft: IF_LEFT[whenLeft],
  };
}
