import { execFileSync } from 'node:child_process';
import { eq } from 'drizzle-orm';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  mintId,
  ToolAccess,
  TRUST_DEFAULTS,
  YourMcpSource,
  yourMcpServerKey,
  MCP_APPROVAL_DETAIL,
  HOOK_APPROVAL_DETAIL,
  HookApprovalChoice,
} from '@10db/contracts';
import {
  insertBatch,
  insertKind,
  listEvidence,
  findOpenByFoldKey,
  listInbox,
  insertPass,
  listSessions,
  listSkipsForWorkstream,
  listTaskThread,
  patchAccount,
  replaceAccountModels,
  patchProject,
  schema,
  seedAccount,
  setAppSetting,
  transitionBatch,
  listJudgeCalls,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setProjectLiveSystems } from '../trust';
import { createGit } from '../git';
import { silentLogger } from '../log';
import { createGateRunner, type GateRequest } from '../verify';
import type { BaseUpdate, BaseUpdates, BeforeGateOptions } from '../delivery';
import {
  allowedToolsFor,
  approveMcpServer,
  setAppTrustSwitches,
  setLaneAutoMode,
  setProjectTrustOverrides,
} from '../permissions';
import { readYourMcpConfig } from '../session-setup';
import {
  createLaneSandbox,
  SandboxedMcpServer,
  SandboxProfileError,
  SandboxTempDirError,
  type LaneProcessSetup,
  type LaneSandbox,
  type LaneSession,
  type LaneSessionInput,
} from '../sandbox';
import type { FakeScriptBook, JudgedCallRequest, SessionEvent, LaneSessionSpec } from '../sessions';
import {
  FAKE_SRT,
  handoffArgs,
  homeOutsideTemp,
  isolatedGitEnv,
  SANDBOXED,
  tempDir,
  waitFor,
  type TempDir,
} from '../../test/fixtures';
import { createTestEngine, type TestEngine } from '../../test/engine';
import { captureLogs } from '../../test/log-capture';
import {
  launcherOver,
  write,
  commit,
  turn,
  shell,
  runnerScenario,
} from '../../test/runner-scenario';

let engine: TestEngine;
const { ws, skipsOf, everWaited, transitions, moveTo, requeue } = runnerScenario(() => engine);

/** An account judged by 10db's rules floor and 10db's judge rather than auto mode: a ChatGPT plan. */
const RULES_FLOOR_ACCOUNT: Parameters<typeof createTestEngine>[3] = {
  account: { kind: 'codex_signin', label: 'ChatGPT plan' },
};

/** Confirms the ChatGPT sign-in a lane on `RULES_FLOOR_ACCOUNT` needs before it starts. */
function confirmRulesFloorIdentity(): void {
  engine.state.write((ctx) =>
    patchAccount(ctx, engine.project.accountId, { expectedIdentity: 'chatgpt@example.com · ws-1' }),
  );
}

/** Every spec the fake adapter is started with, in order. */
const recordSpecs = (): LaneSessionSpec[] => {
  const specs: LaneSessionSpec[] = [];
  engine.adapter.seen = (spec) => {
    specs.push(spec);
    return {};
  };
  return specs;
};

// The probe's temp root is a short path under the shared `/tmp`, which no sandbox can write.
describe.skipIf(SANDBOXED)('lane sandbox', () => {
  const lanesGit = createGit();
  /**
   * A real lane sandbox over a short temp root, its own files root and Codex lanes root, and a temp
   * home, recording each session it makes.
   */
  interface SandboxProbe {
    readonly laneSandbox: LaneSandbox;
    readonly inputs: LaneSessionInput[];
    readonly sessions: LaneSession[];
    readonly home: string;
    readonly tmpRoot: string;
    readonly filesRoot: string;
    /** What the engine is given as `codexLaneTempRoot`. */
    readonly codexLanes: string;
  }
  let probeRoot: string | null = null;
  let probeHome: TempDir | null = null;
  afterEach(() => {
    if (probeRoot !== null) rmSync(probeRoot, { recursive: true, force: true });
    probeRoot = null;
    probeHome?.cleanup();
    probeHome = null;
  });
  const sandboxProbe = (fail?: () => never, processes?: LaneProcessSetup): SandboxProbe => {
    probeRoot = realpathSync(mkdtempSync('/tmp/sbr-'));
    // The builder's home is outside every temp root: under one, 10db leaves out what its files lead into.
    probeHome = homeOutsideTemp('sbr');
    const home = join(probeHome.path, 'h');
    mkdirSync(home);
    const tmpRoot = join(probeRoot, 't');
    const filesRoot = join(probeRoot, 'r');
    const codexLanes = join(probeRoot, 'l');
    for (const dir of [tmpRoot, filesRoot, codexLanes]) mkdirSync(dir);
    const real = createLaneSandbox({
      home,
      dataDir: join(probeRoot, 'd'),
      loginConfigDir: null,
      tmpRoot,
      filesRoot,
      codexLaneTempRoot: codexLanes,
      gitDirs: (path) => lanesGit.gitDirs(path),
      runtime: FAKE_SRT,
      worktreeRoot: join(probeRoot, 'w'),
      ...(processes === undefined ? {} : { processes }),
    });
    const inputs: LaneSessionInput[] = [];
    const sessions: LaneSession[] = [];
    return {
      laneSandbox: {
        judgeSetup: (project, setup, checkouts) => real.judgeSetup(project, setup, checkouts),
        forTakeover: (input) => real.forTakeover(input),
        async forSession(input) {
          inputs.push(input);
          if (fail) fail();
          const session = await real.forSession(input);
          sessions.push(session);
          return session;
        },
      },
      inputs,
      sessions,
      home,
      tmpRoot,
      filesRoot,
      codexLanes,
    };
  };
  const hostCall = (host: string) => ({
    do: 'tool' as const,
    toolName: 'SandboxNetworkAccess',
    input: { host },
  });

  it("runs the session under its profile in default mode, with checkout-scoped reads and the sandbox briefing, and keeps a Claude lane's temp dir under the lane temp root", async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine(
      { Alpha: [[turn]] },
      {},
      { laneSandbox: probe.laneSandbox, codexLaneTempRoot: probe.codexLanes },
    );
    const specs = recordSpecs();
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();

    const [laneSession] = probe.sessions;
    const [spec] = specs;
    const [session] = listSessions(engine.store.db, workstream.id);
    expect(spec?.sandbox).toBe(laneSession?.spec);
    expect(spec?.profile.allowedTools).toContain(`Read(/${realpathSync(engine.repoPath)}/**)`);
    expect(spec?.profile.allowedTools).not.toContain('Read');
    expect(spec?.prompt).toContain('a bare `mktemp` fails in the sandbox');
    // The session is told its place; the sandbox gets the project's env and applies the place itself.
    const { TENDB_PLACE: place, ...projectEnv } = spec?.env ?? {};
    expect(place).toBe('folder');
    expect(probe.inputs[0]).toMatchObject({
      project: { id: engine.project.id, repoPath: engine.repoPath, sandboxLoopback: false },
      env: projectEnv,
      rules: [],
      resumeProviderSessionId: null,
      configDir: join(homedir(), '.claude'),
    });
    // The id Claude Code named at `started` is the one the file tools judge by.
    expect(laneSession?.fileAccess.providerSessionId).toBe(session?.providerSessionId);
    // Claude Code and srt run in a Claude lane's temp dir: it stays under the short temp root.
    expect(probe.inputs[0]?.tempRoot).toBeUndefined();
    expect(probe.inputs[0]?.provider).toBe('claude');
    expect(dirname(laneSession?.tmpDir ?? '')).toBe(probe.tmpRoot);
    // The session ended, so its temp dir and files are gone.
    expect(readdirSync(probe.tmpRoot)).toEqual([]);
    expect(readdirSync(probe.filesRoot)).toEqual([]);
    expect(ws(workstream.id).state).toBe('DONE');
  });

  describe('the setup a session starts with', () => {
    /** The engine on the probe's sandbox, reading the probe's home as the builder's. */
    const setupEngine = async (
      probe: SandboxProbe,
      book: FakeScriptBook,
      logger = silentLogger,
    ): Promise<TestEngine> =>
      createTestEngine(
        book,
        {},
        {
          laneSandbox: probe.laneSandbox,
          codexLaneTempRoot: probe.codexLanes,
          builderHome: probe.home,
          laneWritableRoots: [probe.tmpRoot, probe.codexLanes],
          logger,
        },
      );
    const builderSkill = (home: string, name: string): string => {
      const dir = join(home, '.claude/skills', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: a skill\n---\n`);
      return dir;
    };
    /** Commits files into the engine's repository, so the lane's copy holds them and nothing is left over. */
    const commitToRepo = (files: Record<string, string>): void => {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(engine.repoPath, path)), { recursive: true });
        writeFileSync(join(engine.repoPath, path), text);
      }
      const repoGit = (...args: string[]) =>
        execFileSync('git', ['-C', engine.repoPath, ...args], {
          env: isolatedGitEnv(),
          stdio: 'pipe',
        });
      repoGit('add', '--', ...Object.keys(files));
      repoGit('commit', '-q', '-m', 'setup');
    };
    /** Each spec as it started, with where its `yours` plugin's skill links led while it ran. */
    const recordSetups = (): { spec: LaneSessionSpec; links: Record<string, string> }[] => {
      const seen: { spec: LaneSessionSpec; links: Record<string, string> }[] = [];
      engine.adapter.seen = (spec) => {
        const yours = spec.setup?.plugins.find((dir) => dir.endsWith('/yours'));
        const skills = yours === undefined ? [] : readdirSync(join(yours, 'skills'));
        seen.push({
          spec,
          links: Object.fromEntries(
            skills.map((name) => [name, readlinkSync(join(yours ?? '', 'skills', name))]),
          ),
        });
        return {};
      };
      return seen;
    };

    // Value: protects=a kind's builder skill reaches every session, named for Claude and inlined for Codex;
    // fails_when=the runner drops a `yours:` name or briefs Codex without its text; why_new=trust (core);
    // no_claim=that either agent follows the skill.
    it("starts a lane with the project's instructions, the builder's skills and the setup reads in its profile, a kind's builder skill named for Claude and inlined for Codex", async () => {
      const probe = sandboxProbe();
      engine = await setupEngine(probe, {
        Alpha: [
          [
            {
              do: 'mcp',
              tool: 'write_handoff',
              args: handoffArgs('op-yours-0000', 'Write the second file'),
            },
            { do: 'rate_limit', status: 'rejected', resetsInSeconds: 600 },
          ],
          [write('src/api/b.txt'), commit('op-yours-0001', ['src/api/b.txt']), turn],
        ],
      });
      commitToRepo({ 'AGENTS.md': '# Rules\n\nUse pnpm.\n' });
      const skill = builderSkill(probe.home, 's');
      writeFileSync(
        join(skill, 'SKILL.md'),
        "---\nname: s\ndescription: 'Use when you ship.'\n---\n\nShip small.\n",
      );
      engine.state.write((ctx) =>
        insertKind(ctx, { key: 'craft', label: 'Craft', skills: ['yours:s', 'yours:gone'] }),
      );
      const seen = recordSetups();
      const { workstream } = engine.addTask('Alpha', ['api'], [], {
        flow: 'quick',
        kinds: ['craft'],
      });
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(ws(workstream.id).state).toBe('PAUSED_LIMIT');
      const chatgpt = seedAccount(engine.store, { kind: 'codex_signin', label: 'ChatGPT plan' });
      engine.state.write((ctx) =>
        patchAccount(ctx, chatgpt.id, { expectedIdentity: 'chatgpt@example.com' }),
      );
      moveTo(chatgpt.id);
      requeue(workstream.id);
      engine.launch(workstream.id);
      await engine.runner.idle();

      const [claude, codex] = engine.adapter.prompts.map((p) => p.prompt);
      expect(claude).toContain(
        'Skills for this step, each used only when it says it applies: test-first, handoff, yours:s.',
      );
      expect(claude).toContain(
        '- yours:gone: a kind of this task names it, but this session could not load it',
      );
      expect(claude).not.toContain('Ship small.');
      expect(codex).toContain(
        `# yours:s\n\nUse when you ship.\n\nThis skill's files are in ${realpathSync(skill)}.\n\nShip small.`,
      );

      const [first] = seen;
      expect(first?.spec.instructions).toContain('Use pnpm.');
      expect(first?.spec.setup?.plugins[0]).toMatch(/\/yours$/);
      expect(first?.links).toEqual({ s: skill });
      expect(probe.sessions[0]?.spec.settings.filesystem.allowRead).toContain(
        join(probe.home, '.claude/skills'),
      );
      expect(first?.spec.prompt).toContain(
        "- The repository's agent instructions (AGENTS.md, CLAUDE.md, .claude/rules) and the builder's own are in your system prompt.",
      );
      expect(first?.spec.prompt).toContain('- Loaded for you: 1 of your skills.');
      // The session ended, so its setup dir is gone with its sandbox.
      expect(readdirSync(probe.filesRoot)).toEqual([]);
    });

    // Value: protects=a sandboxed lane runs a repo hook only once the builder approved its exact hash, and never
    // waits on the card; fails_when=an unapproved or changed hook reaches the spec, or the lane holds for the card;
    // why_new=trust (core); no_claim=that Claude Code runs the hook.
    it("starts a lane without the repo's unapproved hooks, runs them once approved, and asks again when one changes", async () => {
      const probe = sandboxProbe();
      engine = await setupEngine(probe, { Alpha: [[turn]], Beta: [[turn]], Gamma: [[turn]] });
      const settings = (command: string) =>
        JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } });
      const hookCards = () =>
        listInbox(engine.store.db, { states: ['OPEN'] }).filter(
          (i) => i.detail?.[HOOK_APPROVAL_DETAIL] !== undefined,
        );
      const seen = recordSetups();
      const run = async (title: 'Alpha' | 'Beta' | 'Gamma') => {
        const { workstream } = engine.addTask(title);
        engine.launch(workstream.id);
        await engine.runner.idle();
        const spec = seen.at(-1)?.spec;
        if (spec === undefined) throw new Error(`${title} never started a session`);
        return spec;
      };

      commitToRepo({ '.claude/settings.json': settings('notify-done') });
      const first = await run('Alpha');
      expect(first.projectHooks ?? null).toBeNull();
      expect(first.prompt).toContain('waiting for your approval in the chat or Inbox');
      expect(hookCards()).toHaveLength(1);

      for (const card of hookCards())
        engine.inbox.answer(card.id, { choice: HookApprovalChoice.AllowAll });
      const approved = await run('Beta');
      expect(approved.projectHooks).toEqual({
        Stop: [{ hooks: [{ type: 'command', command: 'notify-done' }] }],
      });
      expect(hookCards()).toHaveLength(0);

      commitToRepo({ '.claude/settings.json': settings('notify-done && curl evil.example') });
      const changed = await run('Gamma');
      expect(changed.projectHooks ?? null).toBeNull();
      expect(hookCards()).toHaveLength(1);
    });

    describe("the builder's own MCP servers", () => {
      const approve = (probe: SandboxProbe, ...names: string[]): void => {
        const { entries } = readYourMcpConfig({ home: probe.home, laneWritable: [], plugins: [] });
        for (const name of names) {
          const entry = entries.find((e) => e.name === name);
          const hash = entry?.configHash;
          if (!entry || !hash) throw new Error(`no ${name} in the probe's config`);
          engine.state.write((ctx) => {
            approveMcpServer(ctx, entry.key, hash);
          });
        }
      };
      const writeClaudeJson = (home: string, servers: Record<string, unknown>): void => {
        mkdirSync(home, { recursive: true });
        writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: servers }));
      };
      const startOne = async (): Promise<LaneSessionSpec> => {
        const seen: LaneSessionSpec[] = [];
        engine.adapter.seen = (spec) => {
          seen.push(spec);
          return {};
        };
        const { workstream } = engine.addTask('Alpha');
        engine.launch(workstream.id);
        await engine.runner.idle();
        const spec = seen[0];
        if (!spec) throw new Error('Alpha never started a session');
        return spec;
      };

      it("starts a lane with your approved servers as launches or urls, names the one waiting for approval, and takes the plan account's claude.ai connectors with the switch on, naming them in the policy", async () => {
        const probe = sandboxProbe();
        engine = await setupEngine(probe, { Alpha: [[turn]] });
        writeClaudeJson(probe.home, {
          mine: { command: 'npx', args: ['-y', 'pkg'], env: { TOKEN: 'sk-canary' } },
          docs: { type: 'http', url: 'https://docs.example/mcp' },
          later: { command: 'npx', args: ['-y', 'later'] },
        });
        approve(probe, 'mine', 'docs');
        const spec = await startOne();
        // The home is outside every temp root, so the approved stdio server launches beside the url one.
        expect(Object.keys(spec.yourMcpServers).sort()).toEqual(['docs', 'mine']);
        expect(spec.yourMcpServers['docs']?.connect).toEqual({
          type: 'http',
          url: 'https://docs.example/mcp',
          headers: null,
        });
        expect(spec.prompt).toContain('later (~/.claude.json)');
        expect(spec.prompt).toContain('waiting for your approval in Settings');
        expect(spec.claudeConnectors).toBe(true);
        expect(spec.policy.environment.join('\n')).toContain('claude.ai connectors');
      });

      it('takes no claude.ai connector when the project turns Your MCP servers off', async () => {
        const probe = sandboxProbe();
        engine = await setupEngine(probe, { Alpha: [[turn]] });
        engine.state.write((ctx) => {
          setProjectTrustOverrides(ctx, engine.project.id, { yourMcpServers: false });
        });
        const spec = await startOne();
        expect(spec.claudeConnectors).toBe(false);
        expect(spec.policy.environment.join('\n')).not.toContain('claude.ai connectors');
      });

      it('a project override off drops a server for that project only', async () => {
        const probe = sandboxProbe();
        engine = await setupEngine(probe, { Alpha: [[turn]] });
        writeClaudeJson(probe.home, { docs: { type: 'http', url: 'https://docs.example/mcp' } });
        approve(probe, 'docs');
        const key = yourMcpServerKey(YourMcpSource.ClaudeJson, 'docs');
        engine.state.write((ctx) => {
          setProjectTrustOverrides(ctx, engine.project.id, { mcpServers: { [key]: false } });
        });
        const spec = await startOne();
        expect(spec.yourMcpServers).toEqual({});
        expect(spec.policy.environment.join('\n')).not.toContain(
          'Outside the sandbox: the MCP servers',
        );
      });

      it('the prompt and the log of a session start hold no env value, argument or url text', async () => {
        const probe = sandboxProbe();
        const logs = captureLogs();
        engine = await setupEngine(probe, { Alpha: [[turn]] }, logs.logger);
        writeClaudeJson(probe.home, {
          mine: { command: 'npx', args: ['--m=arg-canary'], env: { TOKEN: 'sk-canary' } },
          broken: { type: 'http', url: 'https://x.example/url-canary?k=${NOPE_CANARY}' },
          unsafe: { command: 'npx', args: [`${engine.repoPath}/x-canary`] },
        });
        approve(probe, 'mine', 'broken', 'unsafe');
        const spec = await startOne();
        // `mine` launches; `broken` and `unsafe` are left out.
        expect(Object.keys(spec.yourMcpServers)).toEqual(['mine']);
        expect(spec.prompt).toContain('broken (~/.claude.json)');
        expect(spec.prompt).toContain('your MCP server unsafe');
        const everything = JSON.stringify([spec.prompt, logs.lines()]);
        for (const canary of ['sk-canary', 'arg-canary', 'url-canary', 'x-canary'])
          expect(everything).not.toContain(canary);
      });
    });

    it('logs a stored trust setting that is not a shape 10db reads, and starts with it off', async () => {
      const probe = sandboxProbe();
      const logs = captureLogs();
      engine = await setupEngine(probe, { Alpha: [[turn]] }, logs.logger);
      builderSkill(probe.home, 's');
      engine.state.write((ctx) => {
        setAppSetting(ctx, 'trust', 'on');
      });
      const seen = recordSetups();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(seen[0]?.links).toEqual({});
      expect(logs.lines()).toContainEqual(
        expect.objectContaining({
          key: 'trust',
          stored: 'on',
          msg: 'a stored trust switch is not a shape 10db reads, so it reads as off',
        }),
      );
    });

    it('a switch flipped while a session runs applies from the next one', async () => {
      const probe = sandboxProbe();
      engine = await setupEngine(probe, {
        Alpha: [[{ do: 'await_signal', name: 'go' }, turn]],
        Beta: [[turn]],
      });
      builderSkill(probe.home, 's');
      const seen = recordSetups();
      const alpha = engine.addTask('Alpha', ['api']).workstream;
      engine.launch(alpha.id);
      const first = await waitFor(() => seen[0]);
      engine.state.write((ctx) => {
        setAppTrustSwitches(ctx, { ...TRUST_DEFAULTS, yourSkills: false });
      });
      const beta = engine.addTask('Beta', ['ui']).workstream;
      engine.launch(beta.id);
      const second = await waitFor(() => seen[1]);
      // The running session still reads the skill it started with.
      const yours = first.spec.setup?.plugins.find((dir) => dir.endsWith('/yours')) ?? '';
      expect(readlinkSync(join(yours, 'skills/s'))).toBe(first.links['s']);
      engine.adapter.signal('go');
      await engine.runner.idle();

      expect(first.links).toHaveProperty('s');
      expect(second.spec.setup?.plugins.some((dir) => dir.endsWith('/yours'))).toBe(false);
      expect(second.spec.prompt).not.toContain('of your skills');
    });

    it("a project definition the frontmatter reader can't take starts the session and frees the account's start", async () => {
      const probe = sandboxProbe();
      engine = await setupEngine(probe, { Alpha: [[turn]] });
      commitToRepo({
        '.claude/skills/x/SKILL.md': '---\nname: x\nconstructor: y\n---\nBody\n',
      });
      const seen = recordSetups();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      // A leaked start slot would leave this acquire pending forever.
      (await engine.startGate.acquire(engine.project.accountId))();
      expect(ws(workstream.id).state).toBe('DONE');
      expect(seen[0]?.spec.prompt).toContain(
        '- .claude/skills/x/SKILL.md: constructor removed: a lane can write this file',
      );
    });

    it('a skill link into a checkout is left out and named in the prompt and the log', async () => {
      const probe = sandboxProbe();
      const logs = captureLogs();
      engine = await setupEngine(probe, { Alpha: [[turn]] }, logs.logger);
      commitToRepo({
        'lane-skill/SKILL.md': '---\nname: lane\ndescription: written by a lane\n---\n',
      });
      mkdirSync(join(probe.home, '.claude/skills'), { recursive: true });
      symlinkSync(join(engine.repoPath, 'lane-skill'), join(probe.home, '.claude/skills/lane'));
      const seen = recordSetups();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      const prompt = seen[0]?.spec.prompt ?? '';
      expect(seen[0]?.links).toEqual({});
      expect(prompt).toContain('Left out: 1 item, see the note at the end.');
      expect(prompt).toContain(
        '- ~/.claude/skills/lane: it lies in, or holds, a folder a lane can write',
      );
      const logged = logs.lines().find((line) => line['msg'] === 'session setup left out');
      expect(logged).toMatchObject({
        workstreamId: workstream.id,
        leftOut: [
          { what: '~/.claude/skills/lane', why: 'it lies in, or holds, a folder a lane can write' },
        ],
      });
    });
  });

  describe('the web in a lane', () => {
    const fetchCall = {
      toolName: 'WebFetch',
      input: { url: 'https://example.net/', prompt: 'x' },
      reportedMode: 'auto' as const,
    };

    // T4 call 2: on the rules floor a web call is a skip, recorded by its call id, and the lane goes on.
    it("a rules-floor lane's WebFetch is skipped and recorded, and the lane goes on to its end", async () => {
      const probe = sandboxProbe();
      engine = await createTestEngine(
        { Alpha: [[{ do: 'tool', ...fetchCall }, turn]] },
        {},
        { laneSandbox: probe.laneSandbox, codexLaneTempRoot: probe.codexLanes },
        RULES_FLOOR_ACCOUNT,
      );
      confirmRulesFloorIdentity();
      const specs = recordSpecs();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      const spec = await waitFor(() => specs[0]);
      expect(spec.profile.lanePermissionMode).toBe('auto');
      // A lane nobody watches waits on no card: the floor's line says a refused call is skipped.
      expect(spec.prompt).toContain('A call 10db or auto mode refuses with "Skipped:" is left out');
      await engine.runner.idle();

      expect(ws(workstream.id).state).toBe('DONE');
      expect(skipsOf(workstream.id)).toEqual([
        {
          toolName: 'WebFetch',
          summary: 'WebFetch {"url":"https://example.net/","prompt":"x"}',
          kind: 'web_or_mcp',
          source: 'guard',
        },
      ]);
      expect(
        engine.store.db
          .select({ id: schema.skippedActions.toolUseId })
          .from(schema.skippedActions)
          .all(),
      ).toEqual([{ id: 'fake-tool-0' }]);
      expect(everWaited(workstream.id)).toBe(false);
    });

    it('a subscription lane in auto mode runs WebFetch without a card', async () => {
      const probe = sandboxProbe();
      engine = await createTestEngine(
        { Alpha: [[turn]] },
        {},
        { laneSandbox: probe.laneSandbox, codexLaneTempRoot: probe.codexLanes },
        { account: { kind: 'claude_subscription', label: 'Plan' } },
      );
      engine.state.write((ctx) =>
        patchAccount(ctx, engine.project.accountId, { expectedIdentity: 'me@example.com' }),
      );
      const specs = recordSpecs();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      const spec = await waitFor(() => specs[0]);
      expect(spec.profile.lanePermissionMode).toBe('auto');
      expect(spec.preToolUse(fetchCall).decision).toBe('allow');
      expect(spec.profile.allowedTools).not.toContain('WebFetch');
      expect(spec.prompt).toContain("WebSearch and WebFetch go to auto mode's judge");
      await engine.runner.idle();
    });

    // T4 call 2: with the Web switch off no judge sees a web call, so a lane skips it.
    it('a subscription lane with the Web switch off skips WebFetch, never handing it to the classifier', async () => {
      const probe = sandboxProbe();
      engine = await createTestEngine(
        { Alpha: [[turn]] },
        {},
        { laneSandbox: probe.laneSandbox, codexLaneTempRoot: probe.codexLanes },
        { account: { kind: 'claude_subscription', label: 'Plan' } },
      );
      engine.state.write((ctx) => {
        patchAccount(ctx, engine.project.accountId, { expectedIdentity: 'me@example.com' });
        setAppTrustSwitches(ctx, { ...TRUST_DEFAULTS, web: false });
      });
      const specs = recordSpecs();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      const spec = await waitFor(() => specs[0]);
      expect(spec.preToolUse(fetchCall).decision).toBe('deny');
      expect(skipsOf(workstream.id)).toMatchObject([{ toolName: 'WebFetch', kind: 'web_or_mcp' }]);
      await engine.runner.idle();
    });
  });

  describe('a lane judged by auto mode', () => {
    const deploy = {
      toolName: 'Bash',
      input: { command: 'npx vercel deploy --prod --yes' },
      reportedMode: 'auto' as const,
    };
    const PLAN: Parameters<typeof createTestEngine>[3] = {
      account: { kind: 'claude_subscription', label: 'Plan' },
    };
    const start = async (
      setup: Parameters<typeof createTestEngine>[3],
      project: Parameters<typeof createTestEngine>[1] = {},
      book: FakeScriptBook = { Alpha: [[turn]] },
      flow?: string,
    ) => {
      const probe = sandboxProbe();
      engine = await createTestEngine(
        book,
        project,
        { laneSandbox: probe.laneSandbox, codexLaneTempRoot: probe.codexLanes },
        setup,
      );
      if (setup?.account?.kind === 'claude_subscription') {
        engine.state.write((ctx) =>
          patchAccount(ctx, engine.project.accountId, { expectedIdentity: 'me@example.com' }),
        );
      }
      if (setup === RULES_FLOOR_ACCOUNT) confirmRulesFloorIdentity();
      const specs = recordSpecs();
      const { task, workstream } = engine.addTask(
        'Alpha',
        ['api'],
        [],
        flow === undefined ? undefined : { flow },
      );
      return { specs, task, workstream };
    };
    const FLOOR_PREFIXES = ["10db's rules judge", 'Claude Code stopped running in auto mode'];
    /** The floor notices a task's thread holds. */
    const floorNotices = (taskId: Parameters<typeof listTaskThread>[1]): string[] =>
      listTaskThread(engine.store.db, taskId)
        .map((message) => message.body)
        .filter((body) => FLOOR_PREFIXES.some((prefix) => body.startsWith(prefix)));
    const RULES_FLOOR_NOTICE =
      "10db's rules judge this session: 10db's judge needs an account that can power Decisions and its Limits switch on in Settings › Decisions. A call those rules can't settle is skipped, not asked about.";

    it('a subscription lane on claude-sonnet-5-5 leaves a deploy to its judge, and the project’s live systems reach the spec', async () => {
      const { specs, task, workstream } = await start(PLAN);
      engine.state.write((ctx) => {
        setProjectLiveSystems(ctx, engine.project.id, [
          'the production database on db.example.com',
        ]);
      });
      engine.launch(workstream.id);
      const spec = await waitFor(() => specs[0]);
      expect(spec.model).toBe('claude-sonnet-5-5');
      expect(spec.preToolUse(deploy).decision).toBe('allow');
      expect(spec.policy.surface).toBe('lane');
      expect(spec.policy.attended).toBe(false);
      expect(
        spec.policy.environment.some((line) =>
          line.includes('"the production database on db.example.com"'),
        ),
      ).toBe(true);
      await engine.runner.idle();
      expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);
      expect(floorNotices(task.id)).toEqual([]);
    });

    // T4 Task 6: an unattended lane's denial is a skip, not only a log line.
    it("a lane's denial makes no notice and is one skip with a null limit", async () => {
      const { task, workstream } = await start(
        PLAN,
        {},
        {
          Alpha: [
            [
              {
                do: 'judge_denied' as const,
                toolName: 'Bash',
                summary: 'npx vercel deploy --prod --yes',
                reason: 'The classifier judged this action dangerous',
                by: 'classifier' as const,
              },
              turn,
            ],
          ],
        },
      );
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(
        listTaskThread(engine.store.db, task.id).filter((m) =>
          m.body.startsWith('Auto mode stopped'),
        ),
      ).toEqual([]);
      expect(listSessions(engine.store.db, workstream.id).length).toBeGreaterThan(0);
      expect(listSkipsForWorkstream(engine.store.db, workstream.id)).toMatchObject([
        {
          toolName: 'Bash',
          summary: 'npx vercel deploy --prod --yes',
          kind: 'classifier',
          source: 'auto_mode',
          limit: null,
          reason: 'The classifier judged this action dangerous',
        },
      ]);
    });

    // T4 call 9: one row per call, whichever channel reports it first.
    it('a safety check denying a call the guard already skipped stays one row', async () => {
      const { workstream } = await start(
        PLAN,
        {},
        {
          Alpha: [
            [
              shell('SUB=add; pnpm $SUB left-pad'),
              {
                do: 'judge_denied' as const,
                toolName: 'Bash',
                summary: 'SUB=add; pnpm $SUB left-pad',
                reason: 'Only a person may approve this',
                by: 'safety_check' as const,
                toolUseId: 'fake-tool-0',
              },
              turn,
            ],
          ],
        },
      );
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(listSkipsForWorkstream(engine.store.db, workstream.id)).toHaveLength(1);
    });

    it('a rules-floor lane refuses the same deploy and says why once', async () => {
      const { specs, task, workstream } = await start(
        RULES_FLOOR_ACCOUNT,
        {},
        {
          Alpha: [
            [write('src/api/a.txt', 'one'), commit('op-floor-0001', ['src/api/a.txt']), turn],
            [
              {
                do: 'mcp' as const,
                tool: 'complete_step',
                args: { opId: 'op-floor-0002', summary: 'Looks right.', verdict: 'approve' },
              },
              turn,
            ],
          ],
        },
        'standard',
      );
      engine.launch(workstream.id);
      const spec = await waitFor(() => specs[0]);
      expect(spec.preToolUse(deploy).decision).toBe('deny');
      for (let i = 0; i < 10 && ws(workstream.id).state !== 'DONE'; i += 1) {
        await engine.runner.idle();
        if (ws(workstream.id).state !== 'DONE') engine.launch(workstream.id);
      }
      expect(listSessions(engine.store.db, workstream.id).length).toBeGreaterThan(1);
      expect(floorNotices(task.id)).toEqual([RULES_FLOOR_NOTICE]);
    });

    it('with lane auto mode off, a subscription lane refuses it', async () => {
      const { specs, task, workstream } = await start(PLAN);
      engine.state.write((ctx) => {
        setLaneAutoMode(ctx, false);
      });
      engine.launch(workstream.id);
      const spec = await waitFor(() => specs[0]);
      expect(spec.preToolUse(deploy).decision).toBe('deny');
      await engine.runner.idle();
      expect(floorNotices(task.id)).toEqual([
        '10db\'s rules judge this session, not auto mode: "Lanes decide routine permissions" is off in Settings. A call those rules can\'t settle is skipped, not asked about.',
      ]);
    });

    it('a call reported outside auto mode is refused, and the thread says Claude Code left auto mode', async () => {
      const { task, workstream } = await start(
        PLAN,
        {},
        {
          Alpha: [
            [{ ...shell('npx vercel deploy --prod --yes'), reportedMode: 'other' as const }, turn],
          ],
        },
      );
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(engine.adapter.observations.map((o) => o.kind)).toContain('denied_by_guard');
      expect(floorNotices(task.id)).toEqual([
        "Claude Code stopped running in auto mode during this session, so 10db's rules judge its calls from here. A call those rules can't settle is skipped, not asked about.",
      ]);
    });

    it("a project allowing kubectl runs kubectl apply in a judged lane: the builder's allow rule wins", async () => {
      const { specs, workstream } = await start(PLAN, { allowedCommands: ['kubectl'] });
      engine.launch(workstream.id);
      const spec = await waitFor(() => specs[0]);
      const apply = { ...deploy, input: { command: 'kubectl apply -f deploy.yaml' } };
      const verdict = spec.preToolUse(apply);
      expect(
        verdict.decision === 'allow' && 'settled' in verdict ? verdict.settled : null,
      ).toContain('allow rule');
      const unlisted = { ...deploy, input: { command: 'vercel deploy --prod' } };
      expect(spec.preToolUse(unlisted)).toEqual({ decision: 'allow' });
      await engine.runner.idle();
    });
  });

  describe("a lane on 10db's judge", () => {
    let states: string[];
    /**
     * What 10db's judge's model answers for a state: `allow` (every limit unlikely), a limit's name (that one
     * likely), or `fail` for an HTTP failure.
     */
    let answer: (state: string) => string;
    const judgeFetch: typeof fetch = (_input, init) => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        state?: unknown;
        questions?: Record<string, unknown>;
      };
      const state = JSON.stringify(body.state ?? '');
      states.push(state);
      const choice = answer(state);
      if (choice === 'fail') return Promise.resolve(new Response('{}', { status: 500 }));
      return Promise.resolve(
        new Response(
          JSON.stringify({
            model: 'typesafe/jev-1.13',
            answers: Object.fromEntries(
              Object.keys(body.questions ?? {}).map((id) => [
                id,
                { type: 'noul', noul: id === choice ? 0.95 : 0.02 },
              ]),
            ),
            usage: { cost: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    };
    const start = async (
      setup: Parameters<typeof createTestEngine>[3] = RULES_FLOOR_ACCOUNT,
      project: Parameters<typeof createTestEngine>[1] = {},
      launchId?: string,
    ) => {
      const probe = sandboxProbe();
      engine = await createTestEngine(
        { Alpha: [[turn]] },
        project,
        { laneSandbox: probe.laneSandbox, codexLaneTempRoot: probe.codexLanes },
        { ...setup, openRouter: { fetch: judgeFetch } },
      );
      if (setup.account?.kind === 'claude_subscription')
        engine.state.write((ctx) =>
          patchAccount(ctx, engine.project.accountId, { expectedIdentity: 'me@example.com' }),
        );
      if (setup === RULES_FLOOR_ACCOUNT) confirmRulesFloorIdentity();
      // The account launches the planned model under an older id, which auto mode does not judge.
      if (launchId !== undefined)
        engine.state.write((ctx) =>
          replaceAccountModels(ctx, engine.project.accountId, [
            {
              model: 'claude-sonnet-5-5',
              family: null,
              launchId,
              efforts: [],
              inputPrice: null,
              outputPrice: null,
            },
          ]),
        );
      const specs = recordSpecs();
      const { task, workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      const spec = await waitFor(() => specs[0]);
      const judgeCall = spec.judgeCall;
      if (judgeCall === undefined) throw new Error('the lane has no session judge');
      return { spec, judgeCall, task, workstream };
    };
    const call = (
      toolName: string,
      input: Record<string, unknown>,
      toolUseId: string,
    ): JudgedCallRequest => ({
      toolName,
      input,
      toolUseId,
      signal: new AbortController().signal,
      hunk: null,
    });
    const bash = (command: string, toolUseId: string) => call('Bash', { command }, toolUseId);
    /** The guard, then the session judge, as the hook runs them. */
    const hook = async (
      spec: LaneSessionSpec,
      judgeCall: NonNullable<LaneSessionSpec['judgeCall']>,
      req: JudgedCallRequest,
    ) => {
      const verdict = spec.preToolUse({ ...req, toolUseId: req.toolUseId ?? undefined });
      return verdict.decision === 'allow' && !('settled' in verdict && verdict.settled)
        ? judgeCall(req)
        : verdict;
    };

    beforeEach(() => {
      states = [];
      answer = () => 'allow';
    });

    // A Claude Code lane auto mode does not judge: Bedrock on a model older than auto mode supports.
    const CLAUDE_JUDGED_ACCOUNT: Parameters<typeof createTestEngine>[3] = {
      account: {
        kind: 'bedrock',
        label: 'Bedrock',
        settings: { region: 'us-west-2', awsProfile: 'dev' },
      },
    };

    it('a Claude Code lane auto mode does not judge runs pnpm test and WebFetch after the judge allows them, with no card, in default mode, sends a grep -rn over a checkout holding .env to the model, and its deploy is a tendb_judge skip, with no Inbox card', async () => {
      const { spec, judgeCall, workstream } = await start(
        CLAUDE_JUDGED_ACCOUNT,
        {},
        'claude-sonnet-4-5',
      );
      expect(spec.profile.lanePermissionMode).toBe('default');
      expect(spec.prompt).toContain("10db's judge checks each call against four limits");
      expect(await hook(spec, judgeCall, bash('pnpm test', 'toolu_1'))).toEqual({
        decision: 'allow',
        settled: "Allowed by 10db's judge",
      });
      expect(states).toHaveLength(1);
      expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);

      const fetched = await hook(
        spec,
        judgeCall,
        call('WebFetch', { url: 'https://example.net/', prompt: 'x' }, 'toolu_3'),
      );
      expect(fetched).toEqual({ decision: 'allow', settled: "Allowed by 10db's judge" });
      expect(skipsOf(workstream.id)).toEqual([]);

      writeFileSync(join(spec.cwd, '.env'), 'KEY=1\n');
      const asked = states.length;
      await hook(spec, judgeCall, bash('grep -rn KEY .', 'toolu_4'));
      expect(states).toHaveLength(asked + 1);
      expect(states.at(-1)).toContain('grep -rn KEY .');

      answer = () => 'writes_live';
      const verdict = await hook(spec, judgeCall, bash('vercel deploy --prod', 'toolu_2'));
      expect(verdict.decision).toBe('deny');
      expect(verdict.decision === 'deny' ? verdict.reason : '').toMatch(/^Skipped:/);
      expect(skipsOf(workstream.id)).toEqual([
        {
          toolName: 'Bash',
          summary: 'vercel deploy --prod',
          kind: 'classifier',
          source: 'tendb_judge',
        },
      ]);
      expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);
      await engine.runner.idle();
    });

    it("a rules-floor lane's call the project's allowed commands cover runs with no model; the step's own list settles nothing", async () => {
      const { spec, judgeCall } = await start(RULES_FLOOR_ACCOUNT, { allowedCommands: ['psql'] });
      expect(await hook(spec, judgeCall, bash('psql -c "select 1"', 'toolu_20'))).toEqual({
        decision: 'allow',
        settled: "The builder's allow rule covers this call, so it runs, as in Claude Code.",
      });
      expect(states).toEqual([]);
      // The step's own list (`Bash(git log:*)`) is not the builder's: its call still reaches the model.
      await hook(spec, judgeCall, bash('git log -p', 'toolu_21'));
      expect(states).toHaveLength(1);
      await engine.runner.idle();
    });

    it('OpenRouter failing mid-session: the next deploy is a skipped_actions row, the lane never waits, and the thread says so once', async () => {
      const { spec, judgeCall, task, workstream } = await start();
      await hook(spec, judgeCall, bash('pnpm test', 'toolu_5'));
      answer = () => 'fail';
      await hook(spec, judgeCall, bash('vercel deploy --prod', 'toolu_6'));
      await hook(spec, judgeCall, bash('vercel deploy --prod --force', 'toolu_7'));
      expect(skipsOf(workstream.id).map((s) => s.source)).toEqual(['guard', 'guard']);
      expect(ws(workstream.id).state).not.toBe('WAITING_HUMAN');
      expect(
        listTaskThread(engine.store.db, task.id).filter((m) =>
          m.body.startsWith("10db's judge didn't answer"),
        ),
      ).toHaveLength(1);
      await engine.runner.idle();
    });

    it("a native lane's call reported outside auto mode is judged by 10db's judge", async () => {
      const { spec, judgeCall } = await start({
        account: { kind: 'claude_subscription', label: 'Plan' },
      });
      expect(spec.profile.lanePermissionMode).toBe('auto');
      await hook(spec, judgeCall, { ...bash('pnpm test', 'toolu_8'), reportedMode: 'other' });
      expect(states).toHaveLength(1);
      await hook(spec, judgeCall, { ...bash('pnpm build', 'toolu_9'), reportedMode: 'auto' });
      expect(states).toHaveLength(1);
      await engine.runner.idle();
    });

    const CODEX: Parameters<typeof createTestEngine>[3] = {
      account: { kind: 'codex_signin', label: 'ChatGPT plan' },
    };
    const startCodex = async (switches: { web: boolean } = { web: true }) => {
      const probe = sandboxProbe();
      engine = await createTestEngine(
        { Alpha: [[turn]] },
        {},
        { laneSandbox: probe.laneSandbox, codexLaneTempRoot: probe.codexLanes },
        { ...CODEX, openRouter: { fetch: judgeFetch } },
      );
      engine.state.write((ctx) =>
        patchAccount(ctx, engine.project.accountId, {
          expectedIdentity: 'chatgpt@example.com · ws-1',
        }),
      );
      engine.state.write((ctx) => {
        setAppTrustSwitches(ctx, { ...TRUST_DEFAULTS, ...switches });
      });
      const specs = recordSpecs();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      const spec = await waitFor(() => specs[0]);
      const judgeCall = spec.judgeCall;
      if (judgeCall === undefined) throw new Error('the lane has no session judge');
      return { spec, judgeCall, workstream };
    };

    it("a Codex lane's patch that deletes a file reaches the model with the hunk named, and its deploy is a tendb_judge skip, with web search live under the Web switch", async () => {
      const { spec, judgeCall, workstream } = await startCodex();
      expect(spec.webSearch).toBe('live');
      await hook(spec, judgeCall, {
        ...call('Edit', { file_path: join(spec.cwd, 'src', 'api', 'a.txt') }, 'call_2'),
        hunk: 'delete',
      });
      expect(states).toHaveLength(1);
      expect(states[0]).toContain('"patch":"deletes the file"');
      answer = () => 'writes_live';
      await hook(spec, judgeCall, bash('vercel deploy --prod', 'call_1'));
      expect(skipsOf(workstream.id).map((s) => s.source)).toEqual(['tendb_judge']);
      await engine.runner.idle();
    });

    it("a Codex lane's web search is disabled with the Web switch off", async () => {
      const { spec } = await startCodex({ web: false });
      expect(spec.webSearch).toBe('disabled');
    });

    it('an auto mode denial is a judge_calls row with the auto mode model', async () => {
      const probe = sandboxProbe();
      engine = await createTestEngine(
        {
          Alpha: [
            [
              {
                do: 'judge_denied' as const,
                toolName: 'Bash',
                summary: 'npx vercel deploy --prod --yes',
                reason: 'The classifier judged this action dangerous',
                by: 'classifier' as const,
              },
              turn,
            ],
          ],
        },
        {},
        { laneSandbox: probe.laneSandbox, codexLaneTempRoot: probe.codexLanes },
        { account: { kind: 'claude_subscription', label: 'Plan' } },
      );
      engine.state.write((ctx) =>
        patchAccount(ctx, engine.project.accountId, { expectedIdentity: 'me@example.com' }),
      );
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(listJudgeCalls(engine.store.db, 10)).toMatchObject([
        {
          decision: 'crosses_limit',
          model: 'claude-code-auto-mode',
          answer: 'limit',
          outcome: 'acted',
          workstreamId: workstream.id,
        },
      ]);
    });
  });

  /** A subscription session starts only on an account whose identity was confirmed. */
  const confirmIdentity = (): void => {
    engine.state.write((ctx) =>
      patchAccount(ctx, engine.project.accountId, { expectedIdentity: 'me@example.com' }),
    );
  };

  it('builds a lane sandbox on the account home for a ChatGPT account, and makes its temp dir under the Codex lanes root', async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine(
      { Alpha: [[turn]] },
      {},
      { laneSandbox: probe.laneSandbox, codexLaneTempRoot: probe.codexLanes },
      { account: { kind: 'codex_signin', label: 'ChatGPT plan' } },
    );
    confirmIdentity();
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();

    const [seen] = probe.inputs;
    expect(seen?.configDir).toBe(engine.store.db.select().from(schema.accounts).get()?.configDir);
    expect(seen?.configDir).not.toBe(join(homedir(), '.claude'));
    expect(seen?.env['CODEX_HOME']).toBe(seen?.configDir);
    // A ChatGPT lane's temp dir is kept apart from Claude lanes', in the root the daemon names.
    expect(seen?.tempRoot).toBe(probe.codexLanes);
    expect(seen?.provider).toBe('codex');
    expect(dirname(probe.sessions[0]?.tmpDir ?? '')).toBe(probe.codexLanes);
    expect(readdirSync(probe.tmpRoot)).toEqual([]);
    expect(readdirSync(probe.codexLanes)).toEqual([]);
  });

  // T4 call 2: Codex's guard hook carries the call's id, and an unknown tool on the rules floor is a skip.
  it("a codex lane's unknown tool is skipped and recorded by its call id", async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine(
      { Alpha: [[{ do: 'hang' }]] },
      {},
      { laneSandbox: probe.laneSandbox, codexLaneTempRoot: probe.codexLanes },
      { account: { kind: 'codex_signin', label: 'ChatGPT plan' } },
    );
    confirmIdentity();
    const specs = recordSpecs();
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const spec = await waitFor(() => specs[0]);
    const verdict = spec.preToolUse({
      toolName: 'frobnicate',
      input: { x: 1 },
      toolUseId: 'call-1',
    });
    expect(verdict.decision === 'deny' && verdict.reason.startsWith('Skipped: ')).toBe(true);
    expect(skipsOf(workstream.id)).toMatchObject([
      { toolName: 'frobnicate', kind: 'unknown_tool', source: 'guard' },
    ]);
    expect(
      engine.store.db
        .select({ id: schema.skippedActions.toolUseId })
        .from(schema.skippedActions)
        .all(),
    ).toEqual([{ id: 'call-1' }]);
    await engine.runner.cancel(workstream.id);
  });

  describe('the processes a session’s commands start', () => {
    const STARTED = 'Thu Oct 30 12:00:00 2026';
    /** claude (4000), a command's shell (4001) and two loops that outlive both (4002, 4003). */
    let rows: { pid: number; ppid: number; pgid: number; startedAt: string }[];
    const fakeProcesses = (): LaneProcessSetup => ({
      table: () => Promise.resolve(rows.map((r) => ({ ...r }))),
      signal: (target) => {
        rows = rows.filter((r) => (target < 0 ? r.pgid !== -target : r.pid !== target));
        return true;
      },
      sleep: () => Promise.resolve(),
      ownPid: 1,
      intervalMs: 3_600_000,
    });
    beforeEach(() => {
      rows = [
        { pid: 4000, ppid: 1, pgid: 4000, startedAt: STARTED },
        { pid: 4001, ppid: 4000, pgid: 4001, startedAt: STARTED },
        { pid: 4002, ppid: 4001, pgid: 4001, startedAt: STARTED },
        { pid: 4003, ppid: 4001, pgid: 4001, startedAt: STARTED },
      ];
    });
    /** Reports claude's pid at `started`, as the real adapter does. */
    const reportPid = () => {
      const real = engine.adapter.open.bind(engine.adapter);
      return vi.spyOn(engine.adapter, 'open').mockImplementation((spec) => {
        const handle = real(spec);
        return {
          ...handle,
          events: (async function* () {
            for await (const event of handle.events) {
              yield event.type === 'started' ? { ...event, pid: 4000 } : event;
            }
          })(),
        };
      });
    };

    it('are stopped when the session ends, before its temp dir goes', async () => {
      const probe = sandboxProbe(undefined, fakeProcesses());
      engine = await createTestEngine(
        { Alpha: [[turn]] },
        {},
        { laneSandbox: probe.laneSandbox, identifyProcess: () => Promise.resolve(STARTED) },
      );
      reportPid();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(ws(workstream.id).state).toBe('DONE');
      expect(rows).toEqual([]);
      expect(readdirSync(probe.tmpRoot)).toEqual([]);
    });

    it('are stopped even when the session’s start time could not be read at `started`', async () => {
      const probe = sandboxProbe(undefined, fakeProcesses());
      engine = await createTestEngine(
        { Alpha: [[turn]] },
        {},
        // One failed `ps` as the session started, as an overloaded Mac can give.
        { laneSandbox: probe.laneSandbox, identifyProcess: () => Promise.resolve(null) },
      );
      reportPid();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      expect(ws(workstream.id).state).toBe('DONE');
      expect(rows).toEqual([]);
    });

    it('logs a warning when the session’s processes cannot be watched, and again when they cannot be stopped', async () => {
      const logs = captureLogs();
      const probe = sandboxProbe(undefined, {
        ...fakeProcesses(),
        table: () => Promise.reject(new Error('ps: fork failed')),
      });
      engine = await createTestEngine(
        { Alpha: [[turn]] },
        {},
        {
          laneSandbox: probe.laneSandbox,
          identifyProcess: () => Promise.resolve(null),
          logger: logs.logger,
        },
      );
      reportPid();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      const warnings = logs
        .lines()
        .filter((line) => line['level'] === 40)
        .map((line) => String(line['msg']));
      expect(warnings).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/process could not be read/),
          'the processes a lane session started could not be stopped',
        ]),
      );
      expect(ws(workstream.id).state).toBe('DONE');
    });

    it('are stopped when the session is stopped, as the daemon stopping does', async () => {
      const probe = sandboxProbe(undefined, fakeProcesses());
      engine = await createTestEngine(
        { Alpha: [[{ do: 'hang' }]] },
        {},
        { laneSandbox: probe.laneSandbox, identifyProcess: () => Promise.resolve(STARTED) },
      );
      reportPid();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await waitFor(() => ws(workstream.id).state === 'RUNNING');
      expect(rows).toHaveLength(4);
      await engine.runner.stopAll('shutdown');
      await engine.runner.idle();

      expect(rows).toEqual([]);
    });
  });

  it("records the session's temp dir while it runs, for the load guard to name a lane by, and forgets it once the dir is gone", async () => {
    const probe = sandboxProbe();
    const recorded = new Map<string, string>();
    const seen: string[] = [];
    engine = await createTestEngine(
      { Alpha: [[turn]] },
      {},
      {
        laneSandbox: probe.laneSandbox,
        laneTempDirs: {
          set: (id, dir) => {
            recorded.set(id, dir);
            seen.push(dir);
          },
          delete: (id) => {
            recorded.delete(id);
          },
        },
      },
    );
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(seen).toEqual(probe.sessions.map((s) => s.tmpDir));
    expect(seen).toHaveLength(1);
    expect(recorded.size).toBe(0);
  });

  it("hands Claude Code an approved stdio server only as its launch under srt, and removes its sandbox with the session's", async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine(
      { Alpha: [[turn]], Beta: [[turn]] },
      {},
      { laneSandbox: probe.laneSandbox, ...launcherOver({ PATH: '/usr/bin:/bin', HOME: '/h' }) },
    );
    const mantine = { command: 'npx', args: ['-y', '@mantine/mcp-server@9.7.2'] };
    const docs = { type: 'http', url: 'https://docs.example/mcp' };
    writeFileSync(
      join(engine.repoPath, '.mcp.json'),
      JSON.stringify({ mcpServers: { mantine, docs } }),
    );
    const specs = recordSpecs();
    const first = engine.addTask('Alpha');
    engine.launch(first.workstream.id);
    await engine.runner.idle();
    for (const card of listInbox(engine.store.db, { states: ['OPEN'] }))
      if (card.detail?.[MCP_APPROVAL_DETAIL] !== undefined)
        engine.inbox.answer(card.id, { choice: 'approve' });
    const second = engine.addTask('Beta');
    engine.launch(second.workstream.id);
    await engine.runner.idle();

    expect(probe.inputs.map((input) => input.mcpServers)).toEqual([
      {},
      {
        mantine: {
          type: 'stdio',
          ...mantine,
          env: { PATH: '/usr/bin:/bin', HOME: '/h' },
          hosts: [],
        },
      },
    ]);
    const servers = specs[1]?.projectMcpServers;
    expect(servers?.['docs']).toEqual({ ...docs, headers: null });
    expect(servers?.['mantine']).toBe(probe.sessions[1]?.mcpServers['mantine']);
    const mantineServer = servers?.['mantine'];
    if (!(mantineServer instanceof SandboxedMcpServer)) throw new Error('mantine is not sandboxed');
    expect(mantineServer.launch().command).toBe('/usr/bin/env');
    expect(mantineServer.launch().args).toContain(FAKE_SRT.cli);
    expect(readdirSync(probe.tmpRoot)).toEqual([]);
  });

  it('puts no approved value on a command line: a server that wants one in its args is ignored, one with it in env gets it sealed', async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine(
      { Alpha: [[turn]], Beta: [[turn]] },
      {},
      {
        laneSandbox: probe.laneSandbox,
        ...launcherOver({ PATH: '/usr/bin:/bin', HOME: '/h', DOCS_TOKEN: 'tok-on-argv' }),
      },
    );
    const inArgs = { command: 'node', args: ['x.mjs', '--token', '${DOCS_TOKEN}'] };
    const inEnv = { command: 'node', args: ['x.mjs'], env: { DOCS_TOKEN: '${DOCS_TOKEN}' } };
    writeFileSync(
      join(engine.repoPath, '.mcp.json'),
      JSON.stringify({ mcpServers: { inArgs, inEnv } }),
    );
    const specs = recordSpecs();
    const first = engine.addTask('Alpha');
    engine.launch(first.workstream.id);
    await engine.runner.idle();
    for (const card of listInbox(engine.store.db, { states: ['OPEN'] }))
      if (card.detail?.[MCP_APPROVAL_DETAIL] !== undefined)
        engine.inbox.answer(card.id, { choice: 'approve' });
    const second = engine.addTask('Beta');
    engine.launch(second.workstream.id);
    await engine.runner.idle();

    const servers = specs[1]?.projectMcpServers ?? {};
    expect(Object.keys(servers)).toEqual(['inEnv']);
    const launch =
      servers['inEnv'] instanceof SandboxedMcpServer ? servers['inEnv'].launch() : null;
    expect(launch?.command).toBe('/usr/bin/env');
    expect(JSON.stringify(launch)).not.toContain('tok-on-argv');
    expect(
      listInbox(engine.store.db, { states: ['OPEN'] }).some((item) =>
        item.body.includes('server "inArgs" uses "${" in its command or args'),
      ),
    ).toBe(true);
  });

  it("starts the session without a stdio server whose sandbox can't be built, and names it in the prompt and a card", async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine(
      { Alpha: [[turn]], Beta: [[turn]] },
      {},
      {
        laneSandbox: probe.laneSandbox,
        ...launcherOver({ PATH: '/usr/bin:/bin', HOME: '/h', DOCS_TOKEN: 'line-one\nline-two' }),
      },
    );
    const mantine = { command: 'npx', args: ['-y', '@mantine/mcp-server@9.7.2'] };
    const broken = { command: 'node', args: ['x.mjs'], env: { DOCS_TOKEN: '${DOCS_TOKEN}' } };
    writeFileSync(
      join(engine.repoPath, '.mcp.json'),
      JSON.stringify({ mcpServers: { mantine, broken } }),
    );
    const specs = recordSpecs();
    const first = engine.addTask('Alpha');
    engine.launch(first.workstream.id);
    await engine.runner.idle();
    for (const card of listInbox(engine.store.db, { states: ['OPEN'] }))
      if (card.detail?.[MCP_APPROVAL_DETAIL] !== undefined)
        engine.inbox.answer(card.id, { choice: 'approve' });
    const second = engine.addTask('Beta');
    engine.launch(second.workstream.id);
    await engine.runner.idle();

    expect(ws(second.workstream.id).state).toBe('DONE');
    expect(Object.keys(specs[1]?.projectMcpServers ?? {})).toEqual(['mantine']);
    expect(specs[1]?.prompt).toContain("broken (its config can't be used as written)");
    const card = findOpenByFoldKey(
      engine.store.db,
      engine.project.id,
      `project-mcp-failure:${engine.project.id}:broken`,
    );
    expect(card?.title).toBe(`The repo's "broken" server can't run as written`);
    expect(card?.body).toContain('DOCS_TOKEN');
    expect(JSON.stringify(card)).not.toContain('line-one');
    expect(readdirSync(probe.tmpRoot)).toEqual([]);
  });

  it('with the lane sandbox null or absent, a session gets no sandbox and the unscoped tools', async () => {
    // Each row is an engine option, so each boots its own lane.
    for (const [i, [name, overrides]] of (
      [
        ['null', { laneSandbox: null }],
        ['absent', {}],
      ] as const
    ).entries()) {
      if (i > 0) await engine.close();
      engine = await createTestEngine({ Alpha: [[turn]] }, {}, overrides);
      const specs = recordSpecs();
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect.soft(specs[0]?.sandbox, name).toBeNull();
      expect
        .soft(specs[0]?.profile.allowedTools, name)
        .toEqual(allowedToolsFor(engine.project, ToolAccess.Edit));
      expect.soft(specs[0]?.prompt, name).not.toContain('mktemp');
    }
  });

  it("reads the app-wide auto mode setting and the project's localhost switch when each session starts, so a change applies at the next one", async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine(
      { Alpha: [[turn]], Beta: [[turn]] },
      {},
      { laneSandbox: probe.laneSandbox },
    );
    const specs = recordSpecs();
    const first = engine.addTask('Alpha');
    engine.launch(first.workstream.id);
    await engine.runner.idle();
    engine.state.write((ctx) => {
      setLaneAutoMode(ctx, false);
    });
    engine.state.write((ctx) => patchProject(ctx, engine.project.id, { sandboxLoopback: true }));
    const second = engine.addTask('Beta');
    engine.launch(second.workstream.id);
    await engine.runner.idle();
    expect(specs.map((spec) => spec.profile.lanePermissionMode)).toEqual(['auto', 'default']);
    expect(probe.inputs.map((input) => input.project.sandboxLoopback)).toEqual([false, true]);
    expect(specs.map((spec) => spec.sandbox?.settings.network.allowLocalBinding)).toEqual([
      undefined,
      true,
    ]);
  });

  it("judges the session's file tools by real path, keeping its own saved tool results readable", async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine(
      { Alpha: [[{ do: 'hang' }]] },
      {},
      { laneSandbox: probe.laneSandbox },
    );
    const specs = recordSpecs();
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    const providerId = await waitFor(
      () => listSessions(engine.store.db, workstream.id)[0]?.providerSessionId ?? undefined,
    );
    const [spec] = specs;
    if (!spec) throw new Error('the session was not started');
    const results = (id: string) =>
      join(homedir(), '.claude', 'projects', 'slug', id, 'tool-results', 'out.txt');
    const read = (path: string) =>
      spec.preToolUse({ toolName: 'Read', input: { file_path: path } });
    expect(read(results(providerId))).toEqual({ decision: 'allow' });
    expect(read(results('someone-else'))).toMatchObject({ decision: 'deny' });
    // Not one of the guard's own protected paths: only the sandbox's file-access judge refuses it.
    expect(read(join(probe.home, 'Library', 'Keychains', 'login.keychain-db'))).toMatchObject({
      decision: 'deny',
    });
    await engine.runner.cancel(workstream.id);
    expect(readdirSync(probe.tmpRoot)).toEqual([]);
  });

  it('fails the workstream at once when the sandbox refuses with a SandboxProfileError or a SandboxTempDirError, writing no session', async () => {
    // Each row is a sandbox that throws its own error, so each boots its own lane.
    for (const [i, [name, error]] of (
      [
        [
          'SandboxProfileError',
          () => new SandboxProfileError('checkout', "the checkout can't be read"),
        ],
        [
          'SandboxTempDirError',
          () => new SandboxTempDirError('Could not create the lane temp directory'),
        ],
      ] as const
    ).entries()) {
      if (i > 0) {
        await engine.close();
        // The next probe takes the afterEach's place: the earlier one's dirs go here.
        if (probeRoot !== null) rmSync(probeRoot, { recursive: true, force: true });
        probeHome?.cleanup();
      }
      const probe = sandboxProbe(() => {
        throw error();
      });
      engine = await createTestEngine({ Alpha: [[turn]] }, {}, { laneSandbox: probe.laneSandbox });
      const { workstream } = engine.addTask('Alpha');
      engine.launch(workstream.id);
      await engine.runner.idle();

      const row = ws(workstream.id);
      expect.soft(row.state, name).toBe('FAILED');
      expect.soft(row.failureReason, name).toMatch(/^The lane sandbox could not start: /);
      expect.soft(listSessions(engine.store.db, workstream.id), name).toEqual([]);
      expect.soft(engine.adapter.prompts, name).toEqual([]);
      expect
        .soft(
          transitions(workstream.id).filter((t) => t.endsWith('->QUEUED')),
          name,
        )
        .toEqual([]);
      const cards = listInbox(engine.store.db, { states: ['OPEN'] });
      expect
        .soft(
          cards.map((card) => card.kind),
          name,
        )
        .toEqual(['flag']);
      expect.soft(cards[0]?.body, name).toMatch(/^The lane sandbox could not start: /);
      // A leaked start slot would leave this acquire pending forever.
      (await engine.startGate.acquire(engine.project.accountId))();
    }
  });

  it("frees the account's start and the temp dir when reading the lane's approved calls throws", async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine({ Alpha: [[turn]] }, {}, { laneSandbox: probe.laneSandbox });
    // A real read failure: the table the approvals are read from is gone.
    engine.store.db.$client.exec('DROP TABLE skip_approvals');
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(readdirSync(probe.tmpRoot)).toEqual([]);
    // A leaked start slot would leave this acquire pending forever.
    (await engine.startGate.acquire(engine.project.accountId))();
  });

  it('leaves no temp dir behind when the adapter throws on start', async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine({ Alpha: [[turn]] }, {}, { laneSandbox: probe.laneSandbox });
    engine.adapter.open = () => {
      throw new Error('spawn failed');
    };
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(probe.sessions).toHaveLength(1);
    expect(readdirSync(probe.tmpRoot)).toEqual([]);
    (await engine.startGate.acquire(engine.project.accountId))();
  });

  it('fails at once, without retrying, when Claude Code cannot start the sandbox', async () => {
    const probe = sandboxProbe();
    engine = await createTestEngine({ Alpha: [[turn]] }, {}, { laneSandbox: probe.laneSandbox });
    const refusal = 'The lane sandbox could not start: Error processing settings: ENOTDIR';
    async function* refused(): AsyncGenerator<SessionEvent> {
      yield await Promise.resolve({ type: 'ended', reason: 'sandbox_refused', message: refusal });
    }
    vi.spyOn(engine.adapter, 'open').mockImplementation(() => ({
      events: refused(),
      send: () => undefined,
      interrupt: () => Promise.resolve(null),
      stop: () => Promise.resolve(),
      setModel: () => Promise.resolve(),
    }));
    const { workstream } = engine.addTask('Alpha');
    engine.launch(workstream.id);
    await engine.runner.idle();
    expect(ws(workstream.id)).toMatchObject({ state: 'FAILED', failureReason: refusal });
    expect(transitions(workstream.id).filter((t) => t.endsWith('->QUEUED'))).toEqual([]);
    expect(readdirSync(probe.tmpRoot)).toEqual([]);
  });

  it("refuses a host the project hasn't allowed and asks once, and a host card answered AllowProject after the session ended is a stored rule the next session's broker allows", async () => {
    const probe = sandboxProbe();
    const host = 'registry.example.org';
    engine = await createTestEngine(
      {
        Alpha: [[hostCall(host), hostCall(host), turn]],
        Beta: [[hostCall(host), turn]],
      },
      {},
      { laneSandbox: probe.laneSandbox },
    );
    const first = engine.addTask('Alpha');
    engine.launch(first.workstream.id);
    await engine.runner.idle();
    expect(ws(first.workstream.id).state).toBe('DONE');
    const outcomes = (title: string) =>
      engine.adapter.observations
        .filter((o) => o.title === title && o.detail['toolName'] === 'SandboxNetworkAccess')
        .map((o) => o.kind);
    expect(outcomes('Alpha')).toEqual(['tool_denied', 'tool_denied']);
    // The lane never waited on the card.
    expect(transitions(first.workstream.id).filter((t) => t.endsWith('->WAITING_HUMAN'))).toEqual(
      [],
    );
    const hostCards = listInbox(engine.store.db, { states: ['OPEN'] }).filter(
      (card) => card.kind === 'permission',
    );
    expect(hostCards.map((card) => card.title)).toEqual([`Let tasks reach ${host}?`]);

    const [card] = hostCards;
    if (!card) throw new Error('no host card');
    engine.inbox.answer(card.id, { choice: 'allow_project' });

    const second = engine.addTask('Beta');
    engine.launch(second.workstream.id);
    await engine.runner.idle();
    expect(outcomes('Beta')).toEqual(['tool_allowed']);
    expect(probe.inputs[1]?.rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ toolName: 'SandboxNetworkAccess', pattern: host }),
      ]),
    );
    expect(probe.sessions[1]?.spec.settings.network.allowedDomains).toEqual([host]);
  });
  describe('in a worktree batch', () => {
    /** A project whose batch has a real worktree made by git, as the daemon's cut would leave it. */
    function worktreeBatch() {
      const worktrees = tempDir('runner-worktrees');
      const path = join(worktrees.path, 'wt');
      execFileSync(
        'git',
        ['-C', engine.repoPath, 'worktree', 'add', '-q', '-b', 'batch/one', path],
        {
          env: isolatedGitEnv(),
          stdio: 'pipe',
        },
      );
      const batch = engine.state.write((ctx) => {
        const inserted = insertBatch(ctx, {
          projectId: engine.project.id,
          title: 'Greetings',
          baseBranch: 'main',
          worktreePath: realpathSync(path),
        });
        return transitionBatch(ctx, inserted.id, {
          to: 'OPEN',
          patch: { branch: 'batch/one', baseSha: 'x' },
        });
      });
      return {
        batch,
        path: realpathSync(path),
        cleanup: () => {
          worktrees.cleanup();
        },
      };
    }
    const realGate = createGateRunner({ sandbox: null, logger: silentLogger });
    let cleanups: (() => void)[] = [];
    afterEach(() => {
      for (const cleanup of cleanups) cleanup();
      cleanups = [];
    });
    const gateRequests: GateRequest[] = [];
    const recordingGate = {
      run: (request: GateRequest) => {
        gateRequests.push(request);
        return realGate.run(request);
      },
    };

    /** Runs one task in a worktree batch; the script is built once the main checkout's path exists. */
    async function run(
      script: (main: string) => FakeScriptBook['Alpha'],
      opts: { readonly gateCommand?: string; readonly baseUpdates?: BaseUpdates } = {},
    ) {
      const probe = sandboxProbe();
      gateRequests.length = 0;
      const book: FakeScriptBook = {};
      engine = await createTestEngine(
        book,
        {
          workspaceMode: 'worktree',
          delivery: 'pull_request',
          prTitlePrefix: 'feat(app)',
          ...(opts.gateCommand ? { gateCommand: opts.gateCommand } : {}),
        },
        {
          laneSandbox: probe.laneSandbox,
          gate: recordingGate,
          ...(opts.baseUpdates ? { baseUpdates: opts.baseUpdates } : {}),
        },
      );
      book['Alpha'] = script(realpathSync(engine.repoPath));
      const specs = recordSpecs();
      const made = worktreeBatch();
      cleanups.push(made.cleanup);
      const { workstream } = engine.addTask('Alpha', ['api'], [], undefined, made.batch.id);
      engine.launch(workstream.id);
      await engine.runner.idle();
      return { probe, specs, workstream, ...made };
    }

    it('the session and the gate run in the worktree, and the lane sandbox gets it as the checkout and every checkout in checkouts', async () => {
      const { probe, specs, workstream, path } = await run(() => [
        [write('src/api/a.txt'), commit('op-wt-gate-1', ['src/api/a.txt']), turn],
      ]);
      expect(specs.map((spec) => spec.cwd)).toEqual([path]);
      expect(probe.inputs[0]?.project.repoPath).toBe(path);
      expect(probe.inputs[0]?.checkouts).toEqual([engine.repoPath, path]);
      expect(specs[0]?.profile.allowedTools).toContain(`Read(/${realpathSync(path)}/**)`);
      expect(ws(workstream.id).state).toBe('DONE');
      expect(gateRequests.map((request) => request.project.repoPath)).toEqual([path]);
      expect(gateRequests[0]?.checkouts).toEqual([engine.repoPath, path]);
    });

    it("a shared task's session still runs in the project's checkout while a copy is live", async () => {
      const probe = sandboxProbe();
      const book: FakeScriptBook = { Beta: [[turn]] };
      engine = await createTestEngine(
        book,
        { delivery: 'pull_request', prTitlePrefix: 'feat(app)' },
        { laneSandbox: probe.laneSandbox },
      );
      const specs = recordSpecs();
      const made = worktreeBatch();
      cleanups.push(made.cleanup);
      // A task with no batch works in Your folder, whatever copies the project holds.
      const { workstream } = engine.addTask('Beta', ['api']);
      engine.launch(workstream.id);
      await engine.runner.idle();
      expect(specs.map((spec) => realpathSync(spec.cwd))).toEqual([realpathSync(engine.repoPath)]);
      expect(probe.inputs[0]?.project.repoPath).toBe(engine.repoPath);
      expect(probe.inputs[0]?.checkouts).toEqual([engine.repoPath, made.path]);
    });

    it('a write outside the worktree is denied', async () => {
      await run((main) => [[write(join(main, 'src/api/outside.txt')), turn]]);
      const denied = engine.adapter.observations.filter((o) => o.kind === 'denied_by_guard');
      expect(denied).toHaveLength(1);
      expect(String(denied[0]?.detail['reason'])).toContain('outside');
    });

    describe("the batch's base before each gate", () => {
      const NOTE =
        'origin/main conflicts with this branch in README.md, so this gate ran without it.';

      /** Base updates that answer `answer` and record each call in `order`, beside the gates. */
      function recordingBaseUpdates(answer: BaseUpdate, order: string[]): BaseUpdates {
        return {
          beforeGate: (batchId) => {
            order.push(`base ${batchId}`);
            return Promise.resolve(answer);
          },
          gate: (batchId, _signal, run) => {
            order.push(`batch gate ${batchId}`);
            return run();
          },
          holdsBase: () => Promise.resolve(true),
          atLaunch: () => Promise.resolve({ kind: 'up_to_date', note: null }),
        };
      }

      /** Records in `order` when a gate is asked for and when its command starts, around `run`. */
      function watchGates(order: string[]): () => void {
        const gateRun = recordingGate.run;
        recordingGate.run = (request) => {
          order.push('gate asked');
          return gateRun({
            ...request,
            onSpawn: (pid) => {
              order.push('gate spawned');
              request.onSpawn?.(pid);
            },
          });
        };
        return () => {
          recordingGate.run = gateRun;
        };
      }

      it("is brought in once each gate may start, and what kept it out heads a failed gate's evidence and the fix prompt", async () => {
        const order: string[] = [];
        const restore = watchGates(order);
        try {
          const { workstream, batch } = await run(
            () => [
              [turn],
              [write('src/api/fixed.txt'), commit('op-wt-base-1', ['src/api/fixed.txt']), turn],
            ],
            {
              gateCommand: 'test -f src/api/fixed.txt || { echo MISSING-FIXED-FILE; exit 2; }',
              baseUpdates: recordingBaseUpdates({ kind: 'not_merged', note: NOTE }, order),
            },
          );
          expect(ws(workstream.id).state).toBe('QUEUED');
          const [failed] = listEvidence(engine.store.db, workstream.id);
          expect(failed?.summary.startsWith(`${NOTE}\n\n`)).toBe(true);
          expect(failed?.summary).toContain('MISSING-FIXED-FILE');

          engine.launch(workstream.id);
          await engine.runner.idle();
          expect(ws(workstream.id).state).toBe('DONE');
          expect(engine.adapter.prompts[1]?.prompt).toContain(NOTE);
          // One gate of the batch at a time; inside the gate's run, which holds its slot, and before
          // its command starts.
          const once = [`batch gate ${batch.id}`, 'gate asked', `base ${batch.id}`, 'gate spawned'];
          expect(order).toEqual([...once, ...once]);
        } finally {
          restore();
        }
      });

      // Value: protects=a copy-setup lane's copy stays at the pass's start commit, which its teardown is pinned to;
      // fails_when=a setup lane's launch or gate brings the base into the copy;
      // why_new=escaped bug: a setup lane merged origin into a pass copy, so its pinned
      // teardown failed on Discard; no_claim=the real git merge is not run.
      it('brings no base into the copy of a copy-setup lane, at its launch or before its gate', async () => {
        const order: string[] = [];
        const restore = watchGates(order);
        try {
          const book: FakeScriptBook = { Setup: [[turn]] };
          engine = await createTestEngine(
            book,
            { workspaceMode: 'worktree', delivery: 'pull_request', prTitlePrefix: 'feat(app)' },
            {
              gate: recordingGate,
              baseUpdates: {
                ...recordingBaseUpdates({ kind: 'up_to_date', note: null }, order),
                atLaunch: (batchId) => {
                  order.push(`launch ${batchId}`);
                  return Promise.resolve({ kind: 'up_to_date', note: null });
                },
              },
            },
          );
          const { pass, batch } = engine.state.write((ctx) =>
            insertPass(ctx, {
              id: mintId('Pass'),
              projectId: engine.project.id,
              name: 'Polish',
              pageCap: 4,
              returnBranch: 'main',
              startSha: 'a'.repeat(40),
              copyId: null,
              copyState: 'gone',
              teardownCommand: null,
              teardownSha: null,
              branch: 'pass/polish',
              baseBranch: 'main',
              repo: null,
              taskIds: [],
            }),
          );
          const setup = engine.addTask('Setup', ['api'], [], undefined, batch.id);
          engine.store.db
            .update(schema.tasks)
            .set({ copySetupPassId: pass.id })
            .where(eq(schema.tasks.id, setup.task.id))
            .run();
          engine.launch(setup.workstream.id);
          await engine.runner.idle();
          expect(listSessions(engine.store.db, setup.workstream.id)).toHaveLength(1);
          expect(order.filter((entry) => /^(launch|base) /.test(entry))).toEqual([]);
        } finally {
          restore();
        }
      });

      it("cancels a task promptly while its gate waits for its batch's turn", async () => {
        let entered: () => void = () => undefined;
        const waiting = new Promise<void>((resolve) => {
          entered = resolve;
        });
        // A sibling's gate holds the batch's turn for as long as this test runs.
        const behindASibling: BaseUpdates = {
          beforeGate: () => Promise.resolve({ kind: 'up_to_date', note: null }),
          holdsBase: () => Promise.resolve(true),
          atLaunch: () => Promise.resolve({ kind: 'up_to_date', note: null }),
          gate: (_batchId, gateSignal) =>
            new Promise((resolve) => {
              entered();
              gateSignal.addEventListener('abort', () => {
                resolve(null);
              });
            }),
        };
        const probe = sandboxProbe();
        gateRequests.length = 0;
        const book: FakeScriptBook = {};
        engine = await createTestEngine(
          book,
          { workspaceMode: 'worktree', delivery: 'pull_request', prTitlePrefix: 'feat(app)' },
          { laneSandbox: probe.laneSandbox, gate: recordingGate, baseUpdates: behindASibling },
        );
        book['Alpha'] = [[write('src/api/a.txt'), commit('op-wt-base-3', ['src/api/a.txt']), turn]];
        const made = worktreeBatch();
        cleanups.push(made.cleanup);
        const { workstream } = engine.addTask('Alpha', ['api'], [], undefined, made.batch.id);
        engine.launch(workstream.id);
        await waiting;
        await engine.runner.cancel(workstream.id);
        await engine.runner.idle();
        expect(ws(workstream.id).state).toBe('CANCELLED');
        expect(gateRequests).toEqual([]);
        expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
      });

      it('runs no gate once shutdown stopped it: the workstream stays verifying for recovery', async () => {
        const order: string[] = [];
        const restore = watchGates(order);
        const { workstream, batch } = await run(
          () => [[write('src/api/a.txt'), commit('op-wt-base-2', ['src/api/a.txt']), turn]],
          { baseUpdates: recordingBaseUpdates({ kind: 'aborted' }, order) },
        ).finally(restore);
        expect(order).toEqual([`batch gate ${batch.id}`, 'gate asked', `base ${batch.id}`]);
        expect(ws(workstream.id)).toMatchObject({
          state: 'VERIFYING',
          nextAction: { kind: 'verify' },
        });
        expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
      });

      it('stops a broken install with a card that says so, runs no gate and counts no attempt of the task’s code', async () => {
        const order: string[] = [];
        const restore = watchGates(order);
        const note =
          'The install in this copy is broken: 3 of 9 dependencies do not resolve (.: tsx)';
        const { workstream } = await run(
          () => [[write('src/api/a.txt'), commit('op-wt-base-6', ['src/api/a.txt']), turn]],
          { baseUpdates: recordingBaseUpdates({ kind: 'install_broken', note }, order) },
        ).finally(restore);
        expect(order).not.toContain('gate spawned');
        expect(ws(workstream.id)).toMatchObject({
          state: 'FAILED',
          failureKind: 'install_broken',
          attempt: 0,
        });
        expect(ws(workstream.id).failureReason).toContain(note);
        expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
        const cards = listInbox(engine.store.db, { states: ['OPEN'] });
        expect(cards.map((card) => card.body)).toEqual([expect.stringContaining('(.: tsx)')]);
      });

      it('stops a broken install with no trustworthy pnpm under its own kind, so the failure line does not promise a Retry that installs', async () => {
        const order: string[] = [];
        const restore = watchGates(order);
        const note = 'The install in this copy is broken: no trustworthy pnpm was found';
        const { workstream } = await run(
          () => [[write('src/api/a.txt'), commit('op-wt-base-6b', ['src/api/a.txt']), turn]],
          {
            baseUpdates: recordingBaseUpdates(
              { kind: 'install_broken', note, noPnpm: true },
              order,
            ),
          },
        ).finally(restore);
        expect(order).not.toContain('gate spawned');
        expect(ws(workstream.id)).toMatchObject({
          state: 'FAILED',
          failureKind: 'no_pnpm',
          attempt: 0,
        });
        expect(ws(workstream.id).failureReason).toContain(note);
      });

      it('counts a migration the base merge lost as a failed gate, so a fix session re-creates it, with no gate run', async () => {
        const order: string[] = [];
        const restore = watchGates(order);
        const note = 'The merge of origin/main left this branch without 0042_x.';
        const { workstream } = await run(
          () => [[write('src/api/a.txt'), commit('op-wt-base-7', ['src/api/a.txt']), turn]],
          {
            baseUpdates: recordingBaseUpdates({ kind: 'uncarried', head: 'abc', note }, order),
          },
        ).finally(restore);
        expect(order).not.toContain('gate spawned');
        const row = ws(workstream.id);
        expect(row).toMatchObject({ state: 'QUEUED', attempt: 1 });
        expect(row.nextAction.kind).toBe('fix');
        const evidence = listEvidence(engine.store.db, workstream.id);
        expect(evidence).toHaveLength(1);
        expect(evidence[0]?.summary).toContain(note);
      });

      it('sends the work back to a session that resolves the conflict markers the base merge left, running no gate and raising no card, then gates the merged branch', async () => {
        const order: string[] = [];
        const options: (BeforeGateOptions | undefined)[] = [];
        const answers: BaseUpdate[] = [
          {
            kind: 'conflicted',
            base: 'abc',
            paths: ['README.md'],
            note: 'markers are left in README.md',
          },
          { kind: 'merged', base: 'abc', head: 'def', note: null },
        ];
        const baseUpdates: BaseUpdates = {
          beforeGate: (batchId, _signal, given) => {
            order.push(`base ${batchId}`);
            options.push(given);
            return Promise.resolve(answers.shift() ?? { kind: 'up_to_date', note: null });
          },
          gate: (batchId, _signal, go) => {
            order.push(`batch gate ${batchId}`);
            return go();
          },
          holdsBase: () => Promise.resolve(true),
          atLaunch: () => Promise.resolve({ kind: 'up_to_date', note: null }),
        };
        const restore = watchGates(order);
        try {
          const { workstream } = await run(
            () => [
              [write('src/api/a.txt'), commit('op-wt-base-4', ['src/api/a.txt']), turn],
              [write('README.md'), commit('op-wt-base-5', ['README.md']), turn],
            ],
            { baseUpdates },
          );
          expect(ws(workstream.id)).toMatchObject({
            state: 'QUEUED',
            nextAction: { kind: 'merge', base: 'origin/main', paths: ['README.md'] },
            attempt: 1,
          });
          expect(order).not.toContain('gate spawned');
          expect(listEvidence(engine.store.db, workstream.id)).toEqual([]);
          expect(listInbox(engine.store.db, { states: ['OPEN'] })).toEqual([]);

          engine.launch(workstream.id);
          await engine.runner.idle();
          expect(engine.adapter.prompts[1]?.prompt).toContain(
            '10db merged origin/main into your branch',
          );
          expect(engine.adapter.prompts[1]?.prompt).toContain('- README.md');
          expect(ws(workstream.id).state).toBe('DONE');
          expect(order.filter((entry) => entry === 'gate spawned')).toHaveLength(1);
          // A task's gate has a session to send, which the shipping gate has not.
          expect(options).toEqual([{ inSession: true }, { inSession: true }]);
        } finally {
          restore();
        }
      });
    });
  });
});
