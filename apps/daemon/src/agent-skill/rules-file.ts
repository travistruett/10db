import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RULES_FILE, RULES_LINK, type AgentSkillStatus } from '@10db/contracts';

import { inspectLink, kindOf, makeLink, removeLink } from './links';

const rulesFile = (home: string): string => join(home, RULES_FILE);
const rulesLink = (home: string): string => join(home, RULES_LINK);

function textAt(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/** Whether the rules file is there and where its link stands; changes nothing. */
export const inspectRules = (home: string): NonNullable<AgentSkillStatus['rules']> => ({
  ...inspectLink(rulesLink(home), rulesFile(home)),
  written: kindOf(rulesFile(home)).kind !== 'missing',
});

/**
 * Writes the rules and links them where nothing of the builder's is. A session starting meanwhile reads the old file
 * or the new one, never half of one, and a file that already says this is left alone.
 */
export function installRules(home: string, text: string): void {
  const file = rulesFile(home);
  if (textAt(file) !== text) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const fresh = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      writeFileSync(fresh, text, { flag: 'wx', mode: 0o600 });
      renameSync(fresh, file);
    } finally {
      rmSync(fresh, { force: true });
    }
  }
  makeLink(rulesLink(home), file);
}

/** Removes the link when it is 10db's, then the file. */
export function uninstallRules(home: string): void {
  removeLink(rulesLink(home), rulesFile(home));
  rmSync(rulesFile(home), { force: true });
}
