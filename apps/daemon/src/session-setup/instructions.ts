import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { globsOverlap } from '@10db/contracts';
import { z } from 'zod';
import { readFrontmatter } from '../sandbox';
import { readRepoConfigFile, RepoConfigFileError, REPO_CONFIG_MAX_BYTES } from '../sessions';
import { readCheckoutFile } from './checkout-file';
import { stripBlockComments } from './html-comments';
import { expandImports, type ImportRules } from './imports';
import type { LeftOut } from './left-out';

/** The most instruction text 10db puts in a session's system prompt; whole files past it are left out. */
export const INSTRUCTIONS_MAX_CHARS = 64_000;

/** The most `.claude/rules` files considered, by name; the rest are listed unread. */
export const INSTRUCTIONS_MAX_RULES = 100;

/**
 * Coordination outranks project text: a project's or the builder's file never overrides 10db's own rules
 * for the session.
 */
const PRECEDENCE_LINE =
  "These are the project's and the builder's own instructions, which Claude Code would load itself. " +
  "Follow them, except where 10db's brief for this session says otherwise: 10db's rules on commits, " +
  'pushes, claims and the gate come first.';

const OVER_THE_CAP = 'over the size 10db puts in a system prompt';
const YOURS = '~/.claude/CLAUDE.md';

/** Why a path-scoped rule is not in a lane's prompt: Claude Code loads one only for the files it names. */
export const OUT_OF_SCOPE_REASON =
  "its paths: name none of this task's areas; read it before you change a file it names";

/** A rule's `paths:` frontmatter, as Claude Code reads it: one glob or a list. */
const RulePaths = z.union([z.string(), z.array(z.string())]);

export interface Instructions {
  /** One text for the system prompt, or null when nothing was read. */
  readonly text: string | null;
  /** The files the text holds, in order: checkout-relative, or `~/.claude/CLAUDE.md`. */
  readonly sources: readonly string[];
  readonly leftOut: readonly LeftOut[];
}

interface InstructionsInput {
  readonly checkout: string;
  readonly home: string;
  /** The project's `AGENTS.md`, `CLAUDE.md` and `.claude/rules/*.md`. */
  readonly project: boolean;
  /** The builder's `~/.claude/CLAUDE.md`. */
  readonly yours: boolean;
  /** Every root a lane can write; the builder's file may not lead into one. */
  readonly laneWritable: readonly string[];
  /** The globs of the task's areas, which a path-scoped rule must name to load; null loads every rule. */
  readonly scope: readonly string[] | null;
  /**
   * Present, each file's `@path` imports are inlined as Claude Code does, judged by these rules (a chat's).
   * Absent: none is expanded, as in a lane's text.
   */
  readonly imports?: ImportRules;
}

type Candidate =
  | {
      readonly label: string;
      readonly source: string;
      readonly content: string;
      /** The file's real path, which its relative imports resolve from. */
      readonly real: string;
    }
  | { readonly source: string; readonly refused: string };

/** A source in order, read only when the text still has room for it. */
interface Pending {
  readonly source: string;
  readonly load: () => Candidate | null;
}

function realOrSelf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

function isAtOrUnder(path: string, root: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** A checkout file through the safe reader, inside the checkout's real path only. */
function checkoutFile(checkoutReal: string, source: string, label: string): Pending {
  return {
    source,
    load: () => {
      try {
        const read = readCheckoutFile(checkoutReal, source, REPO_CONFIG_MAX_BYTES);
        return read === null
          ? null
          : {
              label,
              source,
              content: read.bytes.toString('utf8'),
              real: join(checkoutReal, source),
            };
      } catch (error) {
        if (error instanceof RepoConfigFileError) return { source, refused: error.message };
        throw error;
      }
    },
  };
}

function refused(source: string, why: string): Pending {
  return { source, load: () => ({ source, refused: why }) };
}

/** A rule without its frontmatter, or why it stays out: its frontmatter is unreadable or its paths miss the scope. */
function ruleFile(checkoutReal: string, source: string, scope: readonly string[] | null): Pending {
  const file = checkoutFile(checkoutReal, source, 'Project rule');
  return {
    source,
    load: () => {
      const candidate = file.load();
      if (candidate === null || 'refused' in candidate) return candidate;
      const split = readFrontmatter(candidate.content);
      if ('refused' in split) return { source, refused: split.refused };
      const written = split.pairs.find(([key]) => key === 'paths');
      if (written !== undefined) {
        const paths = RulePaths.safeParse(written[1]);
        if (!paths.success) return { source, refused: 'its paths: frontmatter is not globs' };
        const globs = typeof paths.data === 'string' ? [paths.data] : paths.data;
        if (scope !== null && !globs.some((g) => scope.some((s) => globsOverlap(g, s))))
          return { source, refused: OUT_OF_SCOPE_REASON };
      }
      return { ...candidate, content: split.body };
    },
  };
}

function projectSources(checkout: string, scope: readonly string[] | null): Pending[] {
  const checkoutReal = realOrSelf(checkout);
  const found = ['AGENTS.md', 'CLAUDE.md'].map((name) =>
    checkoutFile(checkoutReal, name, 'Project instructions'),
  );
  const rulesSource = '.claude/rules';
  const rules = join(checkoutReal, rulesSource);
  let names: string[];
  try {
    if (realpathSync.native(rules) !== rules)
      return [...found, refused(rulesSource, 'it is a link')];
    names = readdirSync(rules).filter((name) => name.endsWith('.md'));
  } catch {
    return found;
  }
  names.sort();
  for (const [index, name] of names.entries()) {
    const source = `${rulesSource}/${name}`;
    found.push(
      index < INSTRUCTIONS_MAX_RULES
        ? ruleFile(checkoutReal, source, scope)
        : refused(source, `past the ${String(INSTRUCTIONS_MAX_RULES)} rule files 10db reads`),
    );
  }
  return found;
}

/** The builder's own file, which may be a link into a dotfiles folder but never into lane-writable ground. */
function yoursCandidate(home: string, laneWritable: readonly string[]): Candidate | null {
  const path = join(home, '.claude', 'CLAUDE.md');
  try {
    lstatSync(path);
  } catch {
    return null;
  }
  let real: string;
  try {
    real = realpathSync.native(path);
  } catch {
    return { source: YOURS, refused: 'it leads nowhere' };
  }
  if (laneWritable.some((root) => isAtOrUnder(real, realOrSelf(root))))
    return { source: YOURS, refused: 'it leads into a folder a lane can write' };
  try {
    const content = readRepoConfigFile(real);
    return content === null
      ? { source: YOURS, refused: 'it leads nowhere' }
      : { label: 'Your instructions', source: YOURS, content, real };
  } catch (error) {
    if (error instanceof RepoConfigFileError) return { source: YOURS, refused: error.message };
    throw error;
  }
}

/**
 * The project's and the builder's instructions as one text, in the order Claude Code would read them,
 * without block HTML comments. A rule whose `paths:` name none of the scope's globs is left out, as
 * Claude Code loads one only for matching files; a rule's frontmatter is never inlined. `@path` imports
 * are expanded only with `imports` (a chat's): each target is judged by those rules, and what they refuse
 * is replaced by one line saying why.
 */
export function readInstructions(input: InstructionsInput): Instructions {
  const pending: Pending[] = [];
  if (input.project) pending.push(...projectSources(input.checkout, input.scope));
  if (input.yours)
    pending.push({ source: YOURS, load: () => yoursCandidate(input.home, input.laneWritable) });
  const sections: string[] = [];
  const sources: string[] = [];
  const leftOut: LeftOut[] = [];
  let length = PRECEDENCE_LINE.length;
  let full = false;
  const seen = new Set<string>();
  for (const next of pending) {
    if (full) {
      leftOut.push({ what: next.source, why: OVER_THE_CAP });
      continue;
    }
    const candidate = next.load();
    if (candidate === null) continue;
    if ('refused' in candidate) {
      leftOut.push({ what: candidate.source, why: candidate.refused });
      continue;
    }
    // An earlier file's import already put this one in the text.
    if (seen.has(candidate.real)) {
      sources.push(candidate.source);
      continue;
    }
    const stripped = stripBlockComments(candidate.content).trim();
    const heading = `## ${candidate.label} (${candidate.source})\n\n`;
    const content =
      input.imports === undefined
        ? stripped
        : expandImports({
            text: stripped,
            from: candidate.real,
            kind: candidate.source === YOURS ? 'yours' : 'project',
            checkout: input.checkout,
            home: input.home,
            rules: input.imports,
            room: Math.max(
              0,
              INSTRUCTIONS_MAX_CHARS - (length + 2 + heading.length + stripped.length),
            ),
            seen,
          }).text;
    const section = `${heading}${content}`;
    if (length + 2 + section.length > INSTRUCTIONS_MAX_CHARS) {
      full = true;
      leftOut.push({ what: candidate.source, why: OVER_THE_CAP });
      continue;
    }
    length += 2 + section.length;
    sections.push(section);
    sources.push(candidate.source);
  }
  const text = sections.length === 0 ? null : [PRECEDENCE_LINE, ...sections].join('\n\n');
  return { text, sources, leftOut };
}

/**
 * Whether the project's own instructions are in the session's prompt in full, so the briefing may say so
 * instead of telling the session to read `AGENTS.md`: a project file was read and none was left out but a
 * rule for paths outside the task, as Claude Code would leave it. The builder's file alone is not the
 * project's.
 */
export function projectInstructionsLoaded(instructions: Instructions): boolean {
  const project = (source: string): boolean => source !== YOURS;
  return (
    instructions.sources.some(project) &&
    !instructions.leftOut.some((item) => project(item.what) && item.why !== OUT_OF_SCOPE_REASON)
  );
}
