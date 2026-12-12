import { z } from 'zod';
import { ToolIcon } from '../../conversation/tool-words';

/** One repair step in the conversation's words: a verb, what it acted on, and how many in a row said it. */
export interface RepairStepWords {
  readonly icon: ToolIcon;
  readonly verb: string;
  /** A path or word drawn in mono, or null when the verb says it all. */
  readonly target: string | null;
  readonly count: number;
}

/**
 * A step line as the daemon writes it (`copy-setup/session-steps.ts`): the harness's tool, then its subject.
 * Anything else, an agent's sentence for one, stays as the line.
 */
const StepLine = z
  .string()
  .regex(/^[\w.-]+: /)
  .transform((line) => {
    const at = line.indexOf(': ');
    return { tool: line.slice(0, at), subject: line.slice(at + 2) };
  });

const TEN_DB_TOOLS: Readonly<Record<string, string>> = {
  commit: 'Committed',
  prove_app: 'Proved the app',
  cannot_work_out: "Said the app can't be worked out",
};

/** A path inside the setup session's copy: the copy's own folder is the root, so it is cut from the front. */
export function insideCopy(path: string): string {
  const marker = '/work-out-app/';
  const at = path.lastIndexOf(marker);
  if (at !== -1) return path.slice(at + marker.length);
  const parts = path.split('/').filter((part) => part !== '');
  return path.startsWith('/') ? parts.slice(-2).join('/') : path;
}

function words(tool: string, subject: string): Omit<RepairStepWords, 'count'> | null {
  const mcp = /^mcp__10db__(.+)$/.exec(tool);
  if (mcp?.[1] !== undefined) {
    const said = TEN_DB_TOOLS[mcp[1]];
    return said === undefined ? null : { icon: ToolIcon.Plug, verb: said, target: null };
  }
  switch (tool) {
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { icon: ToolIcon.Pencil, verb: 'Changed', target: insideCopy(subject) };
    case 'Write':
      return { icon: ToolIcon.Pencil, verb: 'Wrote', target: insideCopy(subject) };
    case 'Read':
      return { icon: ToolIcon.File, verb: 'Read', target: insideCopy(subject) };
    case 'Grep':
    case 'Glob':
      return { icon: ToolIcon.Search, verb: 'Searched for', target: subject };
    case 'Bash':
      // The daemon keeps only a command's first word, and a bare shell is no word worth showing.
      return subject === '' || subject === 'bash' || subject === 'zsh' || subject === 'sh'
        ? { icon: ToolIcon.Terminal, verb: 'Ran a command', target: null }
        : { icon: ToolIcon.Terminal, verb: 'Ran', target: subject };
    default:
      return null;
  }
}

/** One step line in words; the raw line when its shape isn't a known one. */
export function stepWords(line: string): Omit<RepairStepWords, 'count'> {
  const parsed = StepLine.safeParse(line);
  if (parsed.success) {
    const known = words(parsed.data.tool, parsed.data.subject);
    if (known !== null) return known;
  }
  return { icon: ToolIcon.Brain, verb: line, target: null };
}

/** The steps in order, a run of the same words folded into one with its count. */
export function foldedSteps(lines: readonly string[]): RepairStepWords[] {
  const folded: RepairStepWords[] = [];
  for (const line of lines) {
    const next = stepWords(line);
    const last = folded.at(-1);
    if (last?.verb === next.verb && last.target === next.target)
      folded[folded.length - 1] = { ...last, count: last.count + 1 };
    else folded.push({ ...next, count: 1 });
  }
  return folded;
}

/** A step as a sentence, for a summary line: "Edited AGENTS.md". */
export function stepSentence(step: Omit<RepairStepWords, 'count'>): string {
  return step.target === null ? step.verb : `${step.verb} ${step.target}`;
}
