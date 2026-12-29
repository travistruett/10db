import { clipText, visibleLine, type CardBrief } from '@10db/contracts';
import { fitSentence, fitTitle, lastParts } from './card-words';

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
  /** A running command waits to connect, and the card is withdrawn once it stops waiting. */
  ClosesWithConnection: 'closes_with_connection',
} as const;
export type WhenLeft = (typeof WhenLeft)[keyof typeof WhenLeft];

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
  /** One of 10db's own tools, in the words written for its call (`own-tool-words.ts`). */
  | { readonly kind: 'own'; readonly title: string; readonly happened: string }
  /**
   * A host the project doesn't list. `held` is what waits on the card: a command that has not run, or one that
   * runs and waits to connect. Absent, the connection was refused at once.
   */
  | {
      readonly kind: 'host';
      readonly host: string;
      readonly held?: 'command' | 'connection';
    }
  /** A pass's commit, push or merge, named by its first words, such as `git push`. */
  | { readonly kind: 'git'; readonly call: string };

/** How much of a path, host or tool name fits a sentence of the brief; the card's body holds it whole. */
const NAMED_MAX = 110;

/** A name the agent chose, as one clipped line with its hidden characters shown. */
const named = (text: string): string => clipText(visibleLine(text), NAMED_MAX);

/** What a tool's name says to a person: an MCP tool is `"save issue" in Linear`, and any other is named as it is. */
function toolWords(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp?.[1] !== undefined && mcp[2] !== undefined) {
    // A plugin's server is `plugin_<plugin>_<server>`: the person knows the server, not the plugin around it.
    const server = mcp[1].replace(/^plugin_[^_]+_/, '').replace(/[_-]+/g, ' ');
    return `"${mcp[2].replace(/_+/g, ' ')}" in ${server.charAt(0).toUpperCase()}${server.slice(1)}`;
  }
  return name;
}

/** The sentence that names a tool on a card whose title says something else. */
export const toolSentence = (name: string): string =>
  `The agent wants to use ${named(toolWords(name))}.`;

/** A permission card's title: what the agent wants, as a question, with no JSON and no path past its last two parts. */
export function permissionTitle(subject: PermissionSubject): string {
  return fitTitle(permissionQuestion(subject));
}

function permissionQuestion(subject: PermissionSubject): string {
  switch (subject.kind) {
    case 'command':
      return 'Run this command?';
    case 'loop':
      return 'Start a command that never ends?';
    case 'outside':
      return 'Run this outside the sandbox?';
    case 'read':
      return subject.secret
        ? 'Let tasks read a secret file?'
        : `Let tasks read ${lastParts(subject.paths[0])}?`;
    case 'edit':
      return `Let the agent change ${lastParts(subject.path)}?`;
    case 'host':
      return subject.host.length <= 40
        ? `Let tasks reach ${subject.host}?`
        : 'Let tasks reach a new host?';
    case 'git':
      return `Let the agent run ${subject.call} as you?`;
    case 'own':
      return subject.title;
    case 'tool':
      if (subject.name === 'WebFetch') return 'Let the agent open a web page?';
      if (subject.name === 'WebSearch') return 'Let the agent search the web?';
      if (subject.name === 'Read') return 'Let the agent read something outside its folder?';
      if (subject.name === 'SandboxNetworkAccess') return 'Let a command reach the network?';
      return `Let the agent use ${toolWords(subject.name)}?`;
  }
}

/** The command itself is never quoted here: it is the agent's text, and the card's body shows it. */
function happenedLine(subject: PermissionSubject): string {
  switch (subject.kind) {
    case 'read': {
      const [first, ...more] = subject.paths;
      const rest = more.length === 0 ? '' : ` and ${String(more.length)} more`;
      return `The agent wants to read ${named(first)}${rest}, outside what it may read without asking.`;
    }
    case 'edit':
      return `The agent wants to change ${named(subject.path)}, and none of your rules covers it.`;
    case 'command':
      return 'The agent wants to run the command below, and none of your rules covers it.';
    case 'loop':
      return 'The agent wants to run the command below, which starts something that never ends.';
    case 'outside':
      return 'The agent wants to run the command below outside its sandbox.';
    case 'tool':
      return `The agent wants to use ${named(toolWords(subject.name))}, and none of your rules covers it.`;
    case 'own':
      return fitSentence(subject.happened);
    case 'host':
      return subject.held === 'command'
        ? `The agent wants to run a command that needs ${named(subject.host)}, which isn't on this project's list.`
        : `A command tried to reach ${named(subject.host)}, which isn't on this project's list.`;
    case 'git':
      return `The agent wants to run ${named(subject.call)} as you.`;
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
    case 'own':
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
  [WhenLeft.ClosesWithConnection]:
    'The host stays closed, and the card closes by itself when the command stops waiting.',
};

/** What 10db did with the call before it asked. */
function didLine(subject: PermissionSubject): string {
  if (subject.kind !== 'host' || subject.held === 'command')
    return 'Held the call: it has not run.';
  return subject.held === 'connection'
    ? 'Held the connection: the command waits for it.'
    : 'Refused the connection; the session carries on.';
}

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
    did: [didLine(subject)],
    ifLeft: IF_LEFT[whenLeft],
  };
}
