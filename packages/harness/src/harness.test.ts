import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SKILL_NAMES } from '@10db/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { HARNESS_PLUGIN_DIR, readSkillBody } from './index';

/** Skills load into every session's context, so each one stays small. */
const MAX_SKILL_BYTES = 2048;

describe('the shipped harness plugin', () => {
  it('ships its manifest where the daemon injects it and exactly the five craft skills, each small, described and named after its directory', () => {
    const manifest = join(HARNESS_PLUGIN_DIR, '.claude-plugin', 'plugin.json');
    expect(JSON.parse(readFileSync(manifest, 'utf8'))).toMatchObject({ name: '10db-harness' });
    const root = join(HARNESS_PLUGIN_DIR, 'skills');
    const folders = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(folders.sort()).toEqual([...SKILL_NAMES].sort());
    for (const name of SKILL_NAMES) {
      const text = readFileSync(join(root, name, 'SKILL.md'), 'utf8');
      const block = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
      expect.soft(/^name: (.*)$/m.exec(block)?.[1], `${name} name`).toBe(name);
      expect
        .soft(/^description: (.*)$/m.exec(block)?.[1], `${name} description`)
        .toMatch(/^Use when /);
      expect.soft(Buffer.byteLength(text, 'utf8'), `${name} size`).toBeGreaterThan(200);
      expect.soft(Buffer.byteLength(text, 'utf8'), `${name} size`).toBeLessThan(MAX_SKILL_BYTES);
    }
  });
});

describe('readSkillBody', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('gives each shipped skill without its frontmatter', () => {
    for (const name of SKILL_NAMES) {
      const body = readSkillBody(name);
      expect.soft(body, name).not.toBeNull();
      expect.soft(body, name).not.toMatch(/^---/);
      expect.soft(body, name).not.toContain(`name: ${name}`);
      expect.soft(body?.length, name).toBeGreaterThan(100);
    }
  });

  it('reads from the directory it is given, and gives null for a name that is no skill there', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-body-'));
    dirs.push(dir);
    mkdirSync(join(dir, 'skills', 'planning'), { recursive: true });
    writeFileSync(
      join(dir, 'skills', 'planning', 'SKILL.md'),
      '---\nname: planning\ndescription: Use when x\n---\n\n# Plan\nStep one.\n',
    );
    expect(readSkillBody('planning', dir)).toBe('# Plan\n\nUse when x\n\nStep one.');
    for (const [what, name] of [
      ['a name that is not a craft skill', 'drafts'],
      ['a path out of the skills directory', '../personas/planner'],
      ['a craft skill the directory lacks', 'handoff'],
    ] as const)
      expect.soft(readSkillBody(name, dir), `${what}: ${name}`).toBeNull();
  });
});

/**
 * Sentences that tell an agent to run the gate. 10db runs the gate after each implement step, so a
 * sentence that says not to, or that 10db runs it, is fine. The daemon's brief test holds the same check.
 */
function gateInstructions(text: string): string[] {
  return text
    .replace(/\s*\n\s*/g, ' ')
    .split(/(?<=[.!?:;])\s+/)
    .filter((s) => !/\bnever\b|\bnot\b|\bdon't\b|10db (already )?r[au]ns?\b/i.test(s))
    .filter((s) =>
      /make gate|GATE PASS|\b(re-?)?run\b[^.]*\bgate\b|\bexecute\b[^.]*\bgate\b/i.test(s),
    );
}

describe('the gate in the plugin', () => {
  it('never tells the agent to run the gate in a skill or a persona', () => {
    const files = [
      ...SKILL_NAMES.map((name) => join(HARNESS_PLUGIN_DIR, 'skills', name, 'SKILL.md')),
      ...readdirSync(join(HARNESS_PLUGIN_DIR, 'personas')).map((f) =>
        join(HARNESS_PLUGIN_DIR, 'personas', f),
      ),
    ];
    for (const file of files)
      expect.soft(gateInstructions(readFileSync(file, 'utf8')), file).toEqual([]);
  });
});
