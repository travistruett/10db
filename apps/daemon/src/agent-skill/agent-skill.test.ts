import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentSkillLinkState, RULES_FILE, RULES_LINK } from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import { createAgentSkill, type AgentSkillPlacement } from './index';

let root: string;
let home: string;
let shipped: string;
let base: ReturnType<typeof createTestStore>['store'];
let close: () => void;
let state: StateStore;
let rules: string | null = null;

const VERSION = '0123456789ab';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agent-skill-svc-'));
  home = join(root, 'home');
  shipped = join(root, 'shipped');
  mkdirSync(home);
  mkdirSync(shipped);
  writeFileSync(join(shipped, 'SKILL.md'), 'skill');
  writeFileSync(join(shipped, 'tendb.mjs'), 'cli');
  writeFileSync(join(shipped, 'VERSION'), `${VERSION}\n`);
  ({ store: base, close } = createTestStore());
  state = createStateStore(base, createEventBus());
});
afterEach(() => {
  close();
  rmSync(root, { recursive: true, force: true });
  rules = null;
});

const installable = (): AgentSkillPlacement => ({ kind: 'installable', shippedDir: shipped });
const make = (placement: AgentSkillPlacement) =>
  createAgentSkill({
    state,
    placement,
    home,
    servers: null,
    rules: () => rules,
    logger: silentLogger,
  });

describe('createAgentSkill', () => {
  it('names the folder a link was written through when its parent folder is itself a link', () => {
    const dotfiles = join(root, 'dotfiles');
    mkdirSync(join(dotfiles, 'claude-skills'), { recursive: true });
    mkdirSync(join(home, '.claude'));
    symlinkSync(join(dotfiles, 'claude-skills'), join(home, '.claude', 'skills'));
    const through = realpathSync.native(join(dotfiles, 'claude-skills'));
    const skill = make(installable());
    expect(skill.status().links.map((l) => l.parentLink)).toEqual([through, null]);
    skill.atStart();
    const [claude, codex] = skill.status().links;
    expect(claude).toMatchObject({ state: AgentSkillLinkState.Linked, parentLink: through });
    expect(codex).toMatchObject({ state: AgentSkillLinkState.Linked, parentLink: null });
  });

  it('keeps the version read at start and does not install a bundle replaced since', () => {
    const skill = make(installable());
    expect(skill.shippedVersion()).toBe(VERSION);
    writeFileSync(join(shipped, 'VERSION'), 'ffffffffffff\n');
    expect(skill.shippedVersion()).toBe(VERSION);
    expect(skill.status().version).toBe(VERSION);
    skill.atStart();
    const status = skill.status();
    expect(status.version).toBe(VERSION);
    expect(status.installedVersion).toBeNull();
    expect(status.error).toBe(
      'The shipped skill changed on disk since 10db started; restart 10db to install it.',
    );
  });

  it("links the builder's rules into Claude Code, and never touches a file or a link of theirs", () => {
    const file = join(home, RULES_FILE);
    const link = join(home, RULES_LINK);
    rules = 'Say the size first';
    const skill = make(installable());
    skill.atStart();
    expect(readFileSync(link, 'utf8')).toBe('Say the size first');
    rules = 'Say the size first, always';
    skill.rulesChanged();
    expect(readFileSync(link, 'utf8')).toBe('Say the size first, always');
    // Off takes out both, and a rule changed while it is off writes nothing.
    skill.setEnabled(false);
    skill.rulesChanged();
    expect([existsSync(file), lstatSync(link, { throwIfNoEntry: false })]).toEqual([
      false,
      undefined,
    ]);

    writeFileSync(link, 'mine');
    expect(skill.setEnabled(true).rules?.state).toBe(AgentSkillLinkState.InTheWay);
    skill.setEnabled(false);
    expect(readFileSync(link, 'utf8')).toBe('mine');

    const mine = join(home, 'my-rules.md');
    writeFileSync(mine, 'my rules');
    rmSync(link);
    symlinkSync(mine, link);
    expect(skill.setEnabled(true).rules).toMatchObject({
      state: AgentSkillLinkState.PointsElsewhere,
      target: mine,
      written: true,
    });
    skill.setEnabled(false);
    expect(realpathSync(link)).toBe(realpathSync(mine));
    expect(readFileSync(mine, 'utf8')).toBe('my rules');

    // A daemon that isn't the installed app writes nothing in the builder's home.
    rmSync(link);
    const other = make({ kind: 'not_installable', reason: 'other_data_dir', shippedDir: shipped });
    other.setEnabled(true);
    other.rulesChanged();
    expect([existsSync(file), existsSync(link)]).toEqual([false, false]);
  });
});
