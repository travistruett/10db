import { createHash } from 'node:crypto';
import { cutWhole, SKIP_SUMMARY_MAX } from '@10db/contracts';

// How a skip names a call, and the key a follow-up matches an approved call by. The summary is
// for a person and may be cut; the key is over the whole call but its labels, uncut, so two calls
// that share a prefix never match, and the same call in another worktree does.

/** The one field that says what each known tool does; everything else is a label or a limit. */
const DECIDING: Readonly<Record<string, string>> = {
  Bash: 'command',
  Monitor: 'command',
  WebFetch: 'url',
  WebSearch: 'query',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
  SandboxNetworkAccess: 'host',
};

/**
 * The fields of each tool that label a call and change nothing it does. Every other field is part of
 * its key: a flag such as `dangerouslyDisableSandbox`, or an edit's content.
 */
const LABELS: Readonly<Record<string, readonly string[]>> = {
  Bash: ['description', 'timeout'],
  Monitor: ['description', 'timeout', 'timeout_ms'],
};

const deciding = (toolName: string): string | undefined =>
  Object.hasOwn(DECIDING, toolName) ? DECIDING[toolName] : undefined;

const labelsOf = (toolName: string): readonly string[] =>
  Object.hasOwn(LABELS, toolName) ? (LABELS[toolName] ?? []) : [];

function asJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

/**
 * A call as the builder approves it: its command, url, query, path or host when that and its labels are all
 * it holds; else the tool and its whole input, since a Write's content or a command's sandbox switch is part
 * of what an approval runs.
 */
export function callSummary(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
): { readonly text: string; readonly cut: boolean } {
  const field = deciding(toolName);
  const value = field === undefined ? undefined : input[field];
  const labels = labelsOf(toolName);
  const alone = Object.keys(input).every((key) => key === field || labels.includes(key));
  const whole =
    typeof value === 'string' && value !== '' && alone ? value : `${toolName} ${asJson(input)}`;
  return whole.length > SKIP_SUMMARY_MAX
    ? { text: `${cutWhole(whole, SKIP_SUMMARY_MAX)}…`, cut: true }
    : { text: whole, cut: false };
}

/** JSON with every object's keys sorted, so the same call, or hook, always reads and hashes the same. */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    );
  return value;
}

/** Stands in for the checkout in a key: a raw NUL, which JSON text never holds, so nothing collides. */
const CHECKOUT_MARK = '\u0000checkout\u0000';

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The hex SHA-256 of the tool, a NUL, and the canonical JSON of the call's input without its label
 * fields, with the checkout's path marked where it is a whole path: followed by a separator (a slash,
 * a space, a shell operator), a quote or the end, so `/repo` inside `/repo-other` stays as it is.
 */
export function callKey(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  checkout: string,
): string {
  const labels = labelsOf(toolName);
  const fields = Object.fromEntries(Object.entries(input).filter(([key]) => !labels.includes(key)));
  const json = asJson(canonical(fields));
  const placed =
    checkout === ''
      ? json
      : json.replace(
          new RegExp(`${escapeRegExp(checkout)}(?=[/\\s"'\\\\;&|)]|$)`, 'g'),
          CHECKOUT_MARK,
        );
  return createHash('sha256').update(`${toolName}\0${placed}`).digest('hex');
}

/** A shell call's command, for what reads the program it runs; null for any other call. */
export function shellCommand(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
): string | null {
  const command = input['command'];
  return toolName === 'Bash' && typeof command === 'string' ? command : null;
}
