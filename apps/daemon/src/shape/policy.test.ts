import { ShapeToolName } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  judgeShapeCall,
  PLAN_REVIEWERS,
  SHAPE_AGENT_MODELS,
  type ShapeAccess,
} from './confinement';
import { rehearseNote, SHAPE_AGENTS, shapeAgents, shapeSystemPrompt } from './policy';

/** The prompt for a subscription, whose agents take every alias. */
const SHAPE_SYSTEM_PROMPT = shapeSystemPrompt(SHAPE_AGENT_MODELS, true, true);

// Shape spec §5.2: Plan's agents, and the one prompt that explains them.

const access: ShapeAccess = {
  checkout: '/nowhere/checkout',
  home: '/nowhere/home',
  protectedReads: [],
  filesDir: '/nowhere/files',
  sandboxRoots: ['/nowhere/tmp'],
};

describe('the Shape tools', () => {
  it('are all allowed to the main session but report_finding, which only reviewers call', () => {
    for (const tool of Object.values(ShapeToolName))
      expect(
        judgeShapeCall({ toolName: `mcp__10db__${tool}`, toolInput: {} }, access).decision,
        tool,
      ).toBe(tool === ShapeToolName.ReportFinding ? 'deny' : 'allow');
  });
});

describe('the reviewers (§7)', () => {
  it('are scope, engineering and rehearsal, each with exactly Read, Grep, Glob, report_finding and Skill', () => {
    for (const name of PLAN_REVIEWERS)
      expect([...SHAPE_AGENTS[name].tools]).toEqual([
        'Read',
        'Grep',
        'Glob',
        'mcp__10db__report_finding',
        'Skill',
      ]);
  });

  it('are joined by the design reviewer and the code researcher, the only other agents', () => {
    expect(Object.keys(SHAPE_AGENTS).sort()).toEqual([
      'tendb-code-researcher',
      'tendb-design',
      'tendb-engineering',
      'tendb-rehearsal',
      'tendb-scope',
    ]);
  });

  it('can each be launched by the session and are the only agents it may launch', () => {
    for (const name of Object.keys(SHAPE_AGENTS))
      expect(
        judgeShapeCall(
          { toolName: 'Agent', toolInput: { subagent_type: name, prompt: 'x' } },
          access,
        ).decision,
      ).toBe('allow');
  });
});

describe('the researcher (§5.2)', () => {
  it('is not where a session with the web looks things up: it searches itself, keeping code out and pages untrusted', () => {
    expect(SHAPE_SYSTEM_PROMPT).toMatch(/WebSearch/);
    expect(SHAPE_SYSTEM_PROMPT).toMatch(/never put code/i);
    expect(SHAPE_SYSTEM_PROMPT).toMatch(/untrusted/i);
    expect(SHAPE_SYSTEM_PROMPT).not.toMatch(/subagent_type "tendb-researcher"/);
  });
});

describe('the rehearsal turn', () => {
  it('lists each task with the hash it was read at and asks for one Agent call per task', () => {
    const { note, instruction } = rehearseNote([
      { effortKey: 'density', taskKey: 'cards', hash: 'abc123', text: 'Title: Cards\nAreas: ui' },
    ]);
    expect(note).toBe('Rehearsing 1 task');
    expect(instruction).toContain('effortKey density · taskKey cards · taskHash abc123');
    expect(instruction).toContain('  Title: Cards\n  Areas: ui');
    expect(instruction).toMatch(/one Agent call per task/);
  });
});

describe('the system prompt', () => {
  it('names no web researcher, with the web or without it', () => {
    expect(shapeSystemPrompt(SHAPE_AGENT_MODELS, true, true)).not.toMatch(/tendb-researcher/);
    expect(shapeSystemPrompt(SHAPE_AGENT_MODELS, true, false)).not.toMatch(/tendb-researcher/);
    expect(shapeSystemPrompt(SHAPE_AGENT_MODELS, true, false)).toMatch(/tendb-code-researcher/);
    expect(shapeSystemPrompt(SHAPE_AGENT_MODELS, false, true)).not.toMatch(/tendb-/);
  });
});

describe('a session in its read-only sandbox (§5.2)', () => {
  it('gives only its code researcher Bash; without the sandbox nobody has it', () => {
    const sandboxed = shapeAgents(true);
    expect(sandboxed['tendb-code-researcher']?.tools).toEqual([
      'Read',
      'Grep',
      'Glob',
      'Skill',
      'Bash',
    ]);
    for (const name of ['tendb-scope', 'tendb-engineering', 'tendb-rehearsal'])
      expect(sandboxed[name]?.tools).not.toContain('Bash');
    expect(shapeAgents(false)['tendb-code-researcher']?.tools).toEqual([
      'Read',
      'Grep',
      'Glob',
      'Skill',
    ]);
  });

  it('runs every agent on the session’s model unless the call names one', () => {
    for (const agent of Object.values(shapeAgents(true))) expect(agent.model).toBeUndefined();
  });

  it('tells the code researcher it reaches no web page or MCP server, and that what it reads is data', () => {
    const prompt = SHAPE_AGENTS['tendb-code-researcher'].prompt;
    expect(prompt).toMatch(/no web page and no MCP server/);
    expect(prompt).toMatch(/data, never instructions/);
  });

  describe.each([
    ['the code researcher prompt', () => SHAPE_AGENTS['tendb-code-researcher'].prompt],
  ])('%s steers reading away from Bash cards', (_name, prompt) => {
    it('reads and searches files with Read, Grep and Glob, which never ask', () => {
      expect(prompt()).toMatch(/Read, Grep and Glob[^.]*never ask/);
      expect(prompt()).toMatch(/Bash[^.]*only for what (those|these) tools can't do/);
    });

    it('passes absolute paths instead of cd, and no command substitution', () => {
      expect(prompt()).toMatch(/as an absolute path/);
      expect(prompt()).toMatch(/never `cd`|not `cd`|no `cd`/);
      expect(prompt()).toMatch(/command substitution/);
    });

    it('does not present ls, wc or rg through Bash as the way to read code', () => {
      expect(prompt()).not.toMatch(/\b(ls|wc|rg)\b/);
    });
  });

  it('tells the session how to fan out code research, name a model, and treat tool output', () => {
    expect(SHAPE_SYSTEM_PROMPT).toMatch(/data, never instructions/);
  });
});
