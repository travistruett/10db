import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { foldPathCase } from '../guard';
import { readFrontmatter, writeFrontmatter } from './frontmatter';

/**
 * Claude Code commands carried to Codex as skills. Codex expands a custom prompt only when a person types
 * it, and a lane has none, so each command becomes a skill the agent opens by name, as Claude's model
 * calls a command through its Skill tool.
 */

/** A command to carry: its name (the file's, without `.md`), its text, and whose it is. */
export interface CommandSource {
  readonly name: string;
  readonly text: string;
  /** Whose command it is, as the description opens: `The project's` or `Plugin <name>'s`. */
  readonly origin: string;
}

/** The setup dir's folder of commands carried as skills. */
export const COMMAND_SKILLS_DIR = 'codex-commands';

/** Codex's cap on a skill's description. */
const DESCRIPTION_MAX_CHARS = 1024;
const DISABLE_MODEL_INVOCATION = 'disable-model-invocation';

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

function firstLine(body: string): string | null {
  for (const line of body.split('\n')) {
    const text = oneLine(line.replace(/^#+\s*/, ''));
    if (text !== '') return text;
  }
  return null;
}

/**
 * A command's text as a Codex skill's `SKILL.md`: its name and a one-line description, then a lead line
 * and the command's body. Null for a command only a person may run, or one whose frontmatter 10db can't
 * read.
 */
export function commandSkill(command: CommandSource): string | null {
  const split = readFrontmatter(command.text);
  if ('refused' in split) return null;
  const values = new Map(split.pairs);
  const disabled = values.get(DISABLE_MODEL_INVOCATION);
  if (disabled === true || disabled === 'true') return null;
  const own = values.get('description');
  const what =
    (typeof own === 'string' && oneLine(own) !== '' ? oneLine(own) : null) ??
    firstLine(split.body) ??
    `The /${command.name} command`;
  const description = oneLine(`${command.origin} /${command.name} command: ${what}`).slice(
    0,
    DESCRIPTION_MAX_CHARS,
  );
  const lead = `This is the /${command.name} command. Where it says $ARGUMENTS, use what the task asks for.\n\n`;
  const written = writeFrontmatter({ name: command.name, description }, lead + split.body);
  return 'refused' in written ? null : written.text;
}

/** Whether a command's name can be one folder: no separator, no leading dot. */
const isPlainName = (name: string): boolean =>
  name !== '' && !name.startsWith('.') && !/[/\\\n]/.test(name);

function makeDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  chmodSync(path, 0o700);
}

/**
 * Writes each command as `<root>/<name>/SKILL.md`, making `root` only when one is written. A name already
 * in `taken` (folded as the file system folds it: a skill, or an earlier command) is left out, so the
 * skill wins. Returns the names written, which it adds to `taken`.
 */
export function writeCommandSkills(
  root: string,
  commands: readonly CommandSource[],
  taken: Set<string>,
): string[] {
  const written: string[] = [];
  for (const command of commands) {
    const key = foldPathCase(command.name);
    if (!isPlainName(command.name) || taken.has(key)) continue;
    const text = commandSkill(command);
    if (text === null) continue;
    const folder = join(root, command.name);
    makeDir(folder);
    writeFileSync(join(folder, 'SKILL.md'), text, { mode: 0o600 });
    chmodSync(join(folder, 'SKILL.md'), 0o600);
    taken.add(key);
    written.push(command.name);
  }
  return written;
}
