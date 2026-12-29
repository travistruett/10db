import { basename } from 'node:path';
import {
  CHAT_MOVING,
  DeniedBy,
  FRICTION_NOTE_MAX_CHARS,
  FrictionKind,
  ToolCallKind,
  ToolCallStatus,
  WAITING_FOR_CHOICE,
  type ToolCallView,
} from '@10db/contracts';
import { unwrapShell } from '../guard';
import { OUTBOUND_PATTERNS, SECRET_PATTERN_NAMES } from '../stakeholders';

// What the friction log may hold. An entry 10db writes by itself is fixed words around a tool's name or a
// program's, never a command line, a path, an input, an output or a refusal's reason; a session's note is one
// line that passed the secret check.

/** The outbound scan's secret shapes, and an address that carries a password, which none of them names. */
const SECRETS = [
  ...OUTBOUND_PATTERNS.filter((p) => SECRET_PATTERN_NAMES.includes(p.name)),
  { name: 'url_with_password', pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]*:[^\s/@]+@/i },
];

/** The name of the first secret pattern the text matches, never the match; null when it matches none. */
export function secretIn(text: string): string | null {
  return SECRETS.find(({ pattern }) => pattern.test(text))?.name ?? null;
}

const PROGRAM = /^[a-z][a-z0-9._-]{0,23}$/;
const SUBCOMMAND = /^[a-z][a-z0-9:-]{0,23}$/;
/** The programs whose second word says which problem it was. */
const WITH_SUBCOMMAND: ReadonlySet<string> = new Set([
  'git',
  'gh',
  'pnpm',
  'npm',
  'make',
  'cargo',
  'docker',
]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** An assignment whose value is one plain word, so the word after it is the next one. */
const PLAIN_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=[^"'`$()\\]*$/;

/** The command's program, and its subcommand where listed; null unless both read as plain names. */
function programOf(command: string): string | null {
  const words = command.trim().split(/\s+/);
  let first = words.shift();
  while (first !== undefined && PLAIN_ASSIGNMENT.test(first)) first = words.shift();
  // A quoted value can hold spaces, so what follows one may still be the value.
  if (first === undefined || ASSIGNMENT.test(first)) return null;
  const program = basename(first);
  if (!PROGRAM.test(program)) return null;
  const [next] = words;
  return WITH_SUBCOMMAND.has(program) && next !== undefined && SUBCOMMAND.test(next)
    ? `${program} ${next}`
    : program;
}

/** A tool's own name as an agent reports it; anything longer or stranger is not repeated. */
const TOOL_NAME = /^[A-Za-z0-9_.:-]{1,80}$/;
/** The question tool, which an unattended session is refused by design. */
const ASK_TOOL = 'AskUserQuestion';

function subject(call: ToolCallView): string {
  if (call.kind === ToolCallKind.Command) {
    const program = programOf(unwrapShell(call.command));
    return program === null ? 'a command' : `the command ${program}`;
  }
  return TOOL_NAME.test(call.harnessTool) ? `a call to ${call.harnessTool}` : 'a call';
}

/**
 * Why a chat's change is held while the builder chooses where it goes, or while the chat moves there: 10db
 * working as meant. The reason is only compared, never kept.
 */
const HELD_BY_DESIGN: ReadonlySet<string> = new Set([WAITING_FOR_CHOICE, CHAT_MOVING]);

/** What a shell or the sandbox says when the sandbox stopped a command. */
const SANDBOX_STOPPED = /Operation not permitted|<sandbox_violations>/;

export interface Friction {
  readonly kind: FrictionKind;
  readonly text: string;
}

/** The entry a finished call leaves, or null: a refusal that was not the builder's, or a sandbox failure. */
export function observedFriction(call: ToolCallView): Friction | null {
  if (call.harnessTool === ASK_TOOL) return null;
  if (call.refusal !== null && HELD_BY_DESIGN.has(call.refusal)) return null;
  let found: Friction | null = null;
  if (call.status === ToolCallStatus.Denied && call.deniedBy !== DeniedBy.Builder) {
    const who =
      call.deniedBy === DeniedBy.TenDb
        ? '10db refused'
        : call.deniedBy === DeniedBy.Judge
          ? 'The judge refused'
          : 'The agent refused';
    found = { kind: FrictionKind.Refusal, text: `${who} ${subject(call)}` };
  } else if (
    call.status === ToolCallStatus.Failed &&
    call.kind === ToolCallKind.Command &&
    SANDBOX_STOPPED.test(call.outputTail)
  ) {
    found = { kind: FrictionKind.Sandbox, text: `The sandbox stopped ${subject(call)}` };
  }
  return found === null || secretIn(found.text) !== null ? null : found;
}

export type CheckedNote =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly refusal: string };

const refused = (why: string): CheckedNote => ({ ok: false, refusal: `Not logged: ${why}` });

/** A session's note, trimmed, or why 10db keeps nothing of it. The refusal never repeats the note. */
export function checkedNote(note: string): CheckedNote {
  const text = note.trim();
  if (text === '') return refused('the note is empty.');
  if (/[\r\n\u2028\u2029]/.test(text))
    return refused('a note is one line. Say what went wrong, with no code or file contents.');
  if (text.length > FRICTION_NOTE_MAX_CHARS)
    return refused(`a note is at most ${String(FRICTION_NOTE_MAX_CHARS)} characters.`);
  const hit = secretIn(text);
  return hit === null
    ? { ok: true, text }
    : refused(`it looks like it holds a secret (${hit}). Say it without the value.`);
}
