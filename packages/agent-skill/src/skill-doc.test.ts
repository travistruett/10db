import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMAND_NAMES } from './commands';

// Value: protects=the skill's docs name every command the CLI accepts; fails_when=a command is added to
// COMMANDS without a line in SKILL.md; why_new=escaped gap: the CLI gap audit found commands the docs omit;
// no_claim=the text under a command is right or the command works against the daemon.
describe('SKILL.md', () => {
  it('names every command the CLI accepts', () => {
    const doc = readFileSync(new URL('../skill/SKILL.md', import.meta.url), 'utf8');
    // A name ends at a space or the line's end, so `workstream` isn't found inside `workstreams`.
    const missing = COMMAND_NAMES.filter(
      (name) => !new RegExp(`node \\$T ${name}(\\s|$)`, 'm').test(doc),
    );
    expect(missing).toEqual([]);
  });
});
