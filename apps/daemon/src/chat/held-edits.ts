import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { editPathOf } from '../guard';
import { expandHome, writeAccess } from '../sandbox';
import { readRepoFileBytesIn } from '../sessions';
import type { ChatCall } from './confinement';

// The edits refused while the builder is asked where a session works. A new branch moves the session to a
// worktree, where 10db makes them, so the agent needn't. The daemon writes outside any sandbox, so a file is
// written only where the session's own guard would let an edit land, through no link.

/** What is held of one question, as it is stored; an edit that would pass it is left to the agent. */
const MAX_HELD_CHARS = 1_000_000;

/** The largest file a held edit is made in; one in a larger file is left to the agent. */
const MAX_FILE_BYTES = 16 * 1024 * 1024;

const Replacement = z.object({
  old_string: z.string(),
  new_string: z.string(),
  replace_all: z.boolean().default(false),
});

const HeldChange = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('write'), content: z.string() }),
  z.object({ kind: z.literal('replace'), replacements: z.array(Replacement) }),
]);
type HeldChange = z.infer<typeof HeldChange>;

export const HeldEdit = z.object({
  /** The file, as an absolute path. */
  path: z.string(),
  /** Null where 10db can't make it: a patch that reaches the guard as a path, a notebook, or one too large. */
  change: HeldChange.nullable(),
});
export type HeldEdit = z.infer<typeof HeldEdit>;

function changeOf(toolName: string, input: unknown): HeldChange | null {
  if (toolName === 'Write') {
    const read = z.object({ content: z.string() }).safeParse(input);
    return read.success ? { kind: 'write', content: read.data.content } : null;
  }
  if (toolName === 'Edit') {
    const read = Replacement.safeParse(input);
    return read.success ? { kind: 'replace', replacements: [read.data] } : null;
  }
  if (toolName === 'MultiEdit') {
    const read = z.object({ edits: z.array(Replacement) }).safeParse(input);
    return read.success ? { kind: 'replace', replacements: read.data.edits } : null;
  }
  return null;
}

/** Whether `edit` can be stored whole beside those already held. */
export function fitsBeside(kept: readonly HeldEdit[], edit: HeldEdit): boolean {
  return JSON.stringify([...kept, edit]).length <= MAX_HELD_CHARS;
}

/** What to keep of a refused call; null when it edits no file. */
export function heldEditOf(
  call: Pick<ChatCall, 'toolName' | 'input' | 'cwd'>,
  checkout: string,
): HeldEdit | null {
  const named = editPathOf(call.toolName, call.input);
  if (named === null || named === '') return null;
  const path = resolve(call.cwd ?? checkout, expandHome(named, homedir()));
  const edit = { path, change: changeOf(call.toolName, call.input) };
  return fitsBeside([], edit) ? edit : { path, change: null };
}

/**
 * The text of `rel` under a checkout's real path; null when there is no file, undefined when it is not one of
 * UTF-8 text, is too large, or lies behind a link.
 */
function textOf(realRoot: string, rel: string): string | null | undefined {
  try {
    const file = readRepoFileBytesIn(realRoot, rel, MAX_FILE_BYTES);
    if (file === null) return null;
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes);
  } catch {
    return undefined;
  }
}

/**
 * The text after one held change; undefined when it can't be made on this text. A whole file is written only
 * over the text the agent saw (`asSeen`: the worktree's file was the checkout's).
 */
function changed(text: string | null, change: HeldChange, asSeen: boolean): string | undefined {
  if (change.kind === 'write')
    return asSeen || text === change.content ? change.content : undefined;
  let next = text;
  for (const { old_string: from, new_string: to, replace_all: all } of change.replacements) {
    if (from === '') {
      if (next !== null && next !== '' && next !== to) return undefined;
      next = to;
      continue;
    }
    if (next === null) return undefined;
    const at = next.indexOf(from);
    if (at === -1 || (!all && next.includes(from, at + 1))) return undefined;
    next = all
      ? next.split(from).join(to)
      : `${next.slice(0, at)}${to}${next.slice(at + from.length)}`;
  }
  return next ?? undefined;
}

/** `path` relative to `root` when it is inside it; null otherwise. */
function inside(root: string, path: string): string | null {
  const rel = relative(root, path);
  const out = rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
  return out ? null : rel;
}

/** Whether all of one file's changes were made in the worktree; a file is written once, or not at all. */
function makeFile(
  rel: string,
  changes: readonly (HeldChange | null)[],
  roots: { readonly checkout: string; readonly worktree: string },
): boolean {
  const root = realpathSync(roots.worktree);
  const target = join(root, rel);
  const verdict = writeAccess(target, {
    checkout: root,
    home: homedir(),
    protectedReads: [],
    readList: [],
    configDir: join(homedir(), '.claude'),
    providerSessionId: null,
    sandboxTemp: { roots: [], own: root },
  });
  if (verdict.access !== 'ok' || verdict.viaLink) return false;
  const original = textOf(root, rel);
  if (original === undefined) return false;
  const asSeen = original === textOf(realpathSync(roots.checkout), rel);
  let text = original;
  for (const change of changes) {
    const next = change === null ? undefined : changed(text, change, asSeen);
    if (next === undefined) return false;
    text = next;
  }
  if (text !== null && text !== original) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return true;
}

/** Each file's held changes in the order they were asked for, by its path in the project (a file outside it keeps its own). */
function byFile(
  edits: readonly HeldEdit[],
  checkout: string,
): Map<string, { inProject: boolean; changes: (HeldChange | null)[] }> {
  const files = new Map<string, { inProject: boolean; changes: (HeldChange | null)[] }>();
  for (const { path, change } of edits) {
    const rel = inside(checkout, path) ?? inside(realpathSync(checkout), path);
    const name = rel ?? path;
    const file = files.get(name) ?? { inProject: rel !== null, changes: [] };
    file.changes.push(change);
    files.set(name, file);
  }
  return files;
}

/** The files the held edits name, as `applyHeldEdits` answers them. */
export function heldFiles(edits: readonly HeldEdit[], checkout: string): string[] {
  return [...byFile(edits, checkout).keys()];
}

/**
 * Makes the held edits in the session's worktree, each file's in the order they were asked for. Answers the
 * files made and the ones left to the agent, as paths in the project. Made twice, a replacement changes its file
 * twice, so a caller runs it once for a set of edits.
 */
export function applyHeldEdits(
  edits: readonly HeldEdit[],
  roots: { readonly checkout: string; readonly worktree: string },
): { readonly made: string[]; readonly left: string[] } {
  const made: string[] = [];
  const left: string[] = [];
  for (const [name, { inProject, changes }] of byFile(edits, roots.checkout)) {
    let done = false;
    try {
      done = inProject && makeFile(name, changes, roots);
    } catch {
      // A file that can't be read, judged or written is the agent's to make, as any other left one.
    }
    (done ? made : left).push(name);
  }
  return { made, left };
}
