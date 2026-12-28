import { basename } from 'node:path';
import { parseShell } from './shell-words';

const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);

/**
 * The script inside a shell invocation (`/bin/zsh -lc '<script>'`), which is how Codex can record a command:
 * only when 10db's own shell parser reads the whole command as exactly `<shell> -c <one literal word>`, else
 * the command as it is.
 */
export function unwrapShell(command: string): string {
  const { segments, certain } = parseShell(command);
  const [only] = segments;
  if (!certain || segments.length !== 1 || only === undefined) return command;
  const [shell, flag, script, ...rest] = only.words;
  if (
    shell === undefined ||
    flag === undefined ||
    script === undefined ||
    rest.length > 0 ||
    only.nested.length > 0 ||
    only.separator !== '' ||
    !SHELLS.has(basename(shell)) ||
    !/^-[a-z]*c[a-z]*$/.test(flag) ||
    only.dynamicWords[2] === true
  )
    return command;
  return script;
}
