import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { editPathOf } from '../guard';
import { expandHome, writeAccess } from '../sandbox';
import { readRepoFileBytesIn, type PatchChange } from '../sessions';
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

/** One run of whole lines a Codex patch replaces: the lines it expects there, and the ones it leaves. */
const LineChunk = z.object({ old: z.array(z.string()), new: z.array(z.string()) });
type LineChunk = z.infer<typeof LineChunk>;

const HeldChange = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('write'), content: z.string() }),
  z.object({ kind: z.literal('replace'), replacements: z.array(Replacement) }),
  z.object({ kind: z.literal('lines'), chunks: z.array(LineChunk) }),
]);
type HeldChange = z.infer<typeof HeldChange>;

export const HeldEdit = z.object({
  /** The file, as an absolute path. */
  path: z.string(),
  /** Null where 10db can't make it: a patch's delete or move, a notebook, or one too large. */
  change: HeldChange.nullable(),
});
export type HeldEdit = z.infer<typeof HeldEdit>;

/** A patch's change to one file as it is held. */
function heldPatch(change: PatchChange | null): HeldChange | null {
  if (change === null || change.kind === 'write') return change;
  const chunks = change.chunks.map((chunk) => ({ old: [...chunk.old], new: [...chunk.new] }));
  return { kind: 'lines', chunks };
}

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

/**
 * What to keep of a refused call: its edit, or every file of the Codex patch it is one path of, since the
 * refusal ends the patch before its other paths are asked about. None when it edits no file.
 */
export function heldEditsOf(
  call: Pick<ChatCall, 'toolName' | 'input' | 'cwd' | 'patch'>,
  checkout: string,
): HeldEdit[] {
  const at = (named: string): string => resolve(call.cwd ?? checkout, expandHome(named, homedir()));
  const fitted = (edit: HeldEdit): HeldEdit =>
    fitsBeside([], edit) ? edit : { path: edit.path, change: null };
  if (call.patch !== undefined)
    return call.patch.map(({ path, change }) =>
      fitted({ path: at(path), change: heldPatch(change) }),
    );
  const named = editPathOf(call.toolName, call.input);
  if (named === null || named === '') return [];
  return [fitted({ path: at(named), change: changeOf(call.toolName, call.input) })];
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

/** Where `old` is in `lines`, as whole lines, when it is there once. */
function onlyAt(lines: readonly string[], old: readonly string[]): number | undefined {
  if (old.length === 0) return undefined;
  let found: number | undefined;
  for (let at = 0; at + old.length <= lines.length; at += 1) {
    if (!old.every((line, i) => lines[at + i] === line)) continue;
    if (found !== undefined) return undefined;
    found = at;
  }
  return found;
}

/**
 * The text after a patch's chunks, each placed in the text as it was; undefined when one has no single place or
 * two overlap. As Codex does, a chunk that ends in a blank line is tried without it (the gap before the patch's
 * next file reads as one), and the text ends in a line break.
 */
function withLines(text: string, chunks: readonly LineChunk[]): string | undefined {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const cuts: { at: number; drop: number; put: readonly string[] }[] = [];
  for (const chunk of chunks) {
    const whole = onlyAt(lines, chunk.old);
    const gap = whole === undefined && chunk.old.at(-1) === '';
    const old = gap ? chunk.old.slice(0, -1) : chunk.old;
    const at = gap ? onlyAt(lines, old) : whole;
    if (at === undefined) return undefined;
    const put = gap && chunk.new.at(-1) === '' ? chunk.new.slice(0, -1) : chunk.new;
    cuts.push({ at, drop: old.length, put });
  }
  // Made from the last place to the first, so no cut moves another's place.
  cuts.sort((a, b) => b.at - a.at);
  let above = lines.length;
  for (const { at, drop, put } of cuts) {
    if (at + drop > above) return undefined;
    lines.splice(at, drop, ...put);
    above = at;
  }
  return `${lines.join('\n')}\n`;
}

/**
 * The text after one held change; undefined when it can't be made on this text. A whole file is written only
 * over the text the agent saw (`asSeen`: the worktree's file was the checkout's).
 */
function changed(text: string | null, change: HeldChange, asSeen: boolean): string | undefined {
  if (change.kind === 'write')
    return asSeen || text === change.content ? change.content : undefined;
  if (change.kind === 'lines') return text === null ? undefined : withLines(text, change.chunks);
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
