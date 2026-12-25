import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMAND_NAMES } from './commands';

// Commands have been added with no line in the docs.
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
