import { BuilderOwns } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { GUARDRAIL_PATHS, guardrailHits, guardrailOf } from './paths';
import { OwnershipQuestion, ownershipTest } from './ownership';

describe('the guardrail path list', () => {
  it('answers each row its label, the first matching row winning', () => {
    const cases: [string, string][] = [
      ['.claude/hooks/git-guard.mjs', 'git guard'],
      ['.codex/rules/default.rules', 'Codex rules'],
      ['.claude/settings.json', 'standing approvals'],
      ['.claude/settings.local.json', 'judge policy'],
      ['.codex/config.toml', 'sandbox profile'],
      ['.10db/mcp-hosts.json', 'trust grants'],
      ['.mcp.json', 'MCP servers'],
      ['.git/hooks/pre-push', 'hooks'],
      ['lefthook.yml', 'hooks'],
      ['lefthook-local.yml', 'hooks'],
      ['.lefthook.yaml', 'hooks'],
      ['.claude/agents/implementer.md', 'hooks'],
      ['.codex/agents/implementer.toml', 'hooks'],
      ['.github/workflows/ci.yml', 'CI workflows'],
      ['.github/rulesets/main.json', 'CI workflows'],
    ];
    for (const [path, label] of cases) {
      expect(guardrailOf(path), path).toEqual({ label });
    }
    expect(GUARDRAIL_PATHS.map((row) => row.label)).toEqual([
      'git guard',
      'Codex rules',
      'standing approvals',
      'judge policy',
      'sandbox profile',
      'trust grants',
      'MCP servers',
      'hooks',
      'CI workflows',
    ]);
  });

  it('matches a directory row on the directory itself and what is under it, not a sibling', () => {
    expect(guardrailOf('.claude/hooks')?.label).toBe('git guard');
    expect(guardrailOf('.claude/hooks-old/x')?.label).toBe('hooks');
    expect(guardrailOf('.github/workflows-notes.md')).toBeNull();
  });

  it('answers null for ordinary paths, instructions, secrets and Claude Code bookkeeping', () => {
    for (const path of [
      'src/app.ts',
      'AGENTS.md',
      '.env',
      '.git/config',
      'apps/daemon/lefthook.yml',
      '.claude/.cc-writes/x.tmp',
      '.claude/hooks/.claude/.cc-writes/x.tmp',
    ]) {
      expect(guardrailOf(path), path).toBeNull();
    }
  });

  it("holds the repository's own hooks folders as hooks, in either case, after the named rows", () => {
    const folders = ['.githooks', '.claude'];
    const hooks = { label: 'hooks' };
    expect(guardrailOf('.githooks/pre-push', folders)).toEqual(hooks);
    expect(guardrailOf('.githooks', folders)).toEqual(hooks);
    expect(guardrailOf('.GitHooks/pre-push', folders)).toEqual(hooks);
    expect(guardrailOf('.githooks-notes.md', folders)).toBeNull();
    expect(guardrailOf('.claude/hooks/git-guard.mjs', folders)?.label).toBe('git guard');
    expect(guardrailOf('.githooks/pre-push')).toBeNull();
    expect(guardrailHits(['src/a.ts', '.githooks/pre-push'], folders)).toEqual([
      { path: '.githooks/pre-push', ...hooks },
    ]);
  });

  it('reports each hit with its path and label', () => {
    expect(guardrailHits(['src/a.ts', '.mcp.json', '.github/workflows/ci.yml'])).toEqual([
      { path: '.mcp.json', label: 'MCP servers' },
      { path: '.github/workflows/ci.yml', label: 'CI workflows' },
    ]);
    expect(guardrailHits(['src/a.ts'])).toEqual([]);
  });
});

describe('the ownership test', () => {
  const no = { yes: false, confidence: 1 };

  it('keeps Guardrails for a path hit whatever the judge reads', () => {
    const result = ownershipTest({
      guardrailHits: 1,
      judged: {
        [OwnershipQuestion.OneWayDoor]: no,
        [OwnershipQuestion.ProductAndTaste]: no,
        [OwnershipQuestion.Promise]: no,
      },
      floor: 0.8,
    });
    expect(result.owns).toEqual([BuilderOwns.Guardrails]);
    expect(result.doubt).toEqual([]);
  });

  it('adds an owner for a yes at the floor, and treats a yes below it or no answer as doubt', () => {
    const result = ownershipTest({
      guardrailHits: 0,
      judged: {
        [OwnershipQuestion.OneWayDoor]: { yes: true, confidence: 0.8 },
        [OwnershipQuestion.ProductAndTaste]: { yes: true, confidence: 0.79 },
        [OwnershipQuestion.Promise]: null,
      },
      floor: 0.8,
    });
    expect(result.owns).toEqual([BuilderOwns.OneWayDoor]);
    expect(result.doubt).toEqual([OwnershipQuestion.ProductAndTaste, OwnershipQuestion.Promise]);
  });

  it('removes nothing for a confident no', () => {
    const result = ownershipTest({
      guardrailHits: 0,
      judged: { [OwnershipQuestion.Promise]: no },
      floor: 0.8,
    });
    expect(result).toEqual({ owns: [], doubt: [] });
  });
});
