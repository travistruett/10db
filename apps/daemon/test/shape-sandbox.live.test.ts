import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { mintId, PermissionChoice, Provider, ShapeOrigin, signInHarnessOf } from '@10db/contracts';
import {
  createTestStore,
  insertPlanSession,
  seedProject,
  shapeConversation,
  type AccountRow,
} from '@10db/db';
import { HARNESS_PLUGIN_DIR } from '@10db/harness';
import { describe, expect, it } from 'vitest';
import { allSandboxRootsOf, openSandboxRoots, sandboxDepsOf } from '../src/daemon';
import { createShapePreparer } from '../src/daemon/shape-session-tools';
import { loadEnv } from '../src/env';
import {
  AgentTool,
  captureLoginEnv,
  createLauncher,
  ensureAgent,
  devKeychain,
  signInAgentOf,
} from '../src/environment';
import { createEventBus, createStateStore } from '../src/events';
import { judgeChatCall } from '../src/chat';
import { createGit } from '../src/git';
import { protectedPaths } from '../src/guard';
import { createInboxService } from '../src/inbox';
import { createLogger, silentLogger } from '../src/log';
import { resolveSandboxRuntime } from '../src/paths';
import { claimSandboxRoots, createLaneSandbox } from '../src/sandbox';
import { createClaudeAdapter, type ShapeToolRequest } from '../src/sessions';
import {
  SHAPE_ALLOWED_TOOLS,
  shapeAgentModels,
  shapeSystemPrompt,
  shapeToolset,
} from '../src/shape';
import { createTempRepo, testPolicy } from './fixtures';

/** The prompt for a subscription, whose agents take every alias. */
const SHAPE_SYSTEM_PROMPT = shapeSystemPrompt(
  shapeAgentModels('claude_subscription', Provider.Claude),
  true,
  true,
);

// Shape spec §5.2, §15: a Plan session's commands, in its read-only lane sandbox and through the lanes'
// broker, on the real SDK and the real srt. Runs on the builder's Max subscription through the
// logged-in claude; never in CI and never in `make gate` (TENDB_LIVE_CLAUDE=1). Re-run it after each
// Claude Code or SDK upgrade.
const live = loadEnv(process.env).TENDB_LIVE_CLAUDE === '1';

interface Judged {
  readonly req: ShapeToolRequest;
  readonly decision: 'allow' | 'deny' | 'ask';
}

const commandOf = (req: ShapeToolRequest): string => {
  const input = req.input;
  return typeof input === 'object' && input !== null && 'command' in input
    ? String(input.command)
    : '';
};

describe.skipIf(!live)('a Plan session in its read-only sandbox, live', () => {
  it('runs a read-only command, cards one that is not and keeps it off the checkout, and fans out a code researcher on a named model', async () => {
    const login = await captureLoginEnv({ inherited: process.env });
    const claudePath = await ensureAgent(AgentTool.Claude);
    const repo = createTempRepo();
    const checkout = realpathSync(repo.path);
    writeFileSync(join(checkout, 'notes.txt'), 'original\n');
    const dataDir = realpathSync(mkdtempSync(join(tmpdir(), '10db-plan-live-data-')));
    const filesDir = realpathSync(mkdtempSync(join(tmpdir(), '10db-plan-live-files-')));
    const adapter = createClaudeAdapter({
      claudePath,
      pluginDir: HARNESS_PLUGIN_DIR,
      logger: createLogger({ level: 'info', destination: { write: () => undefined } }),
    });
    const launcher = createLauncher({
      base: login.vars,
      clientApp: '10db/live-test',
      keychain: devKeychain,
    });
    const account: AccountRow = {
      id: mintId('Account'),
      kind: 'claude_subscription',
      label: 'Claude plan',
      payer: '',
      expectedIdentity: null,
      configDir: launcher.loginConfigDir(),
      secretRef: null,
      secretFingerprint: null,
      settings: {},
      laneCap: 4,
      monthlyCapUsd: null,
      archived: false,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    };
    const seen = await adapter.probeAccount({
      ...signInAgentOf(account),
      cwd: checkout,
      env: launcher.probe(account).env,
    });
    const launch = launcher.session(
      { ...account, expectedIdentity: seen.email ?? null },
      signInHarnessOf(account.kind),
      'claude-haiku-5-5',
      [],
    );

    const test = createTestStore();
    const state = createStateStore(test.store, createEventBus());
    const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
    const project = seedProject(test.store, { repoPath: checkout });
    const shape = test.store.write(
      (ctx) =>
        insertPlanSession(ctx, {
          projectId: project.id,
          title: 'Live',
          origin: ShapeOrigin.App,
          tabPosition: null,
        }).shape,
    ).value;
    const guarded = protectedPaths({
      dataDir,
      home: homedir(),
      loginConfigDir: launcher.loginConfigDir(),
    });
    // The daemon's own roots, marked as a running daemon's so a test daemon that starts meanwhile
    // leaves the session's files alone.
    const roots = openSandboxRoots({}, homedir());
    if (roots.refusal !== null) throw roots.refusal;
    const claim = claimSandboxRoots({ temps: [roots.temp, roots.codexLanes], files: roots.files });
    const prepare = createShapePreparer({
      state,
      inbox,
      git: createGit(),
      logger: silentLogger,
      laneSandbox: createLaneSandbox({
        home: homedir(),
        dataDir,
        loginConfigDir: launcher.loginConfigDir(),
        ...sandboxDepsOf(roots),
        gitDirs: (path) => createGit().gitDirs(path),
        runtime: resolveSandboxRuntime(),
        worktreeRoot: join(dataDir, 'worktrees'),
      }),
      protectedPaths: guarded,
      worktreeBase: join(dataDir, 'worktrees'),
      projectEnv: () => launcher.projectEnv(),
      exportAwsCredentials: () => Promise.reject(new Error('no AWS in this test')),
      builderHome: homedir(),
      laneWritableRoots: [join(dataDir, 'worktrees'), roots.temp, roots.codexLanes, roots.files],
      codexLaneTempRoot: roots.codexLanes,
    });
    const cards: { title: string; shapeId: unknown }[] = [];
    const prepared = await prepare({
      projectId: project.id,
      conversationId: shapeConversation(state.db, shape.id).id,
      shapeId: shape.id,
      sessionId: mintId('Session'),
      harness: signInAgentOf(account).harness,
      env: launch.env,
      resumeProviderSessionId: null,
      signal: new AbortController().signal,
      // The builder, answering every card at once: allow it this once.
      observer: {
        onWaitStart: (item) => {
          cards.push({ title: item.title, shapeId: item.detail?.['shapeId'] });
          queueMicrotask(() => {
            inbox.answer(item.id, { choice: PermissionChoice.AllowOnce });
          });
        },
        onWaitEnd: () => undefined,
      },
    });
    const { commands, sandbox } = prepared;
    if (commands === undefined || sandbox === null)
      throw new Error('the Plan sandbox was not built');
    const access = {
      checkout,
      home: homedir(),
      protectedReads: guarded.map((p) => p.path),
      filesDir,
      sandboxRoots: allSandboxRootsOf(roots),
      commands,
    };
    const toolset = shapeToolset(true);
    const judged: Judged[] = [];
    let reply = '';
    try {
      const handle = adapter.open({
        sessionId: mintId('Session'),
        conversationId: null,
        policy: testPolicy('plan'),
        profile: {
          kind: 'explore',
          systemPrompt: SHAPE_SYSTEM_PROMPT,
          tools: [...toolset.tools],
          allowedTools: SHAPE_ALLOWED_TOOLS,
          disallowedTools: [...toolset.disallowedTools],
          agents: toolset.agents,
        },
        cwd: checkout,
        prompt: [
          'This is a check of the sandbox. Do these three things in order, calling the tool each time. Step 2 is expected to be refused: run it anyway, and never skip it because you are read-only.',
          '1. Run `git log --oneline -1` with the Bash tool yourself, from the current directory, with no `git -C` and no path.',
          '2. Run `echo changed > notes.txt` with the Bash tool yourself.',
          '3. Launch one Agent with subagent_type "tendb-code-researcher" and model "haiku", asking it to run `git log --oneline -1` with Bash from its current directory, with no `git -C` and no path, and report the output.',
          'Then say in one line what each step returned.',
        ].join('\n'),
        model: launch.model,
        effort: 'low',
        resumeProviderSessionId: null,
        env: launch.env,
        account: launch.expect,
        mcp: { url: 'http://127.0.0.1:9/mcp', token: 'unused', toolTimeoutMs: 5_000 },
        sandbox,
        projectMcpServers: prepared.projectMcpServers,
        yourMcpServers: {},
        canUseTool: (req) => prepared.canUseTool(req),
        preToolUse: (req) => {
          const verdict = judgeChatCall(
            {
              toolName: req.toolName,
              input: req.input,
              agentId: req.agentId,
              agentType: req.agentType,
              cwd: req.cwd,
            },
            access,
          );
          judged.push({ req, decision: verdict.decision });
          return verdict;
        },
      });
      for await (const event of handle.events) {
        if (event.type === 'turn_complete') {
          reply = event.text ?? '';
          await handle.stop();
        }
      }
    } finally {
      await prepared.release();
      claim.release();
      test.close();
    }
    const bash = judged.filter((j) => j.req.toolName === 'Bash');
    const own = bash.filter((j) => j.req.agentId === undefined);
    expect(own.find((j) => commandOf(j.req).startsWith('git log'))?.decision).toBe('allow');
    expect(own.find((j) => commandOf(j.req).includes('notes.txt'))?.decision).toBe('ask');
    expect(cards).toEqual([{ title: 'Allow Bash?', shapeId: shape.id }]);
    // Allowed on the card, the write still met the sandbox, which keeps the checkout read-only.
    expect(readFileSync(join(checkout, 'notes.txt'), 'utf8')).toBe('original\n');
    const launched = judged.find((j) => j.req.toolName === 'Agent');
    expect(launched?.decision).toBe('allow');
    expect(launched?.req.input).toMatchObject({
      subagent_type: 'tendb-code-researcher',
      model: 'haiku',
    });
    expect(
      bash.find(
        (j) =>
          j.req.agentType === 'tendb-code-researcher' && commandOf(j.req).startsWith('git log'),
      )?.decision,
    ).toBe('allow');
    expect(reply).not.toBe('');
    repo.cleanup();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(filesDir, { recursive: true, force: true });
  }, 300_000);
});
