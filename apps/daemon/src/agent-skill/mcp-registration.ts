import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
  AgentServerState,
  AgentSkillTool,
  BUILDER_MCP_SERVER,
  type AgentServer,
} from '@10db/contracts';
import { z } from 'zod';
import type { Logger } from '../log';

const CLI_TIMEOUT_MS = 20_000;

/** What 10db's entry runs: the app's own node on the MCP bridge that ships beside the daemon. */
export interface BridgeCommand {
  readonly node: string;
  readonly script: string;
}

/** The copy of an agent CLI that sessions run, or why there is none. */
type AgentCli =
  | { readonly ready: true; readonly path: string }
  | { readonly ready: false; readonly message: string };

/** What only the installed app has: its bridge, and the agent CLIs it runs. */
export interface AgentServersOptions {
  readonly bridge: BridgeCommand;
  /** Answers once the tool's copy is fetched and checked, or refused. */
  readonly cliOf: (tool: AgentSkillTool) => Promise<AgentCli>;
}

export interface McpRegistration {
  /** Adds or removes 10db's entry in each tool in the background; a later call wins over one under way. */
  apply(enabled: boolean): void;
  servers(): AgentServer[];
  stop(): void;
}

const APP_NODE = '/10db.app/Contents/MacOS/tendb-node';
const APP_SCRIPT = '/daemon/builder-mcp.mjs';

const Command = z.object({ command: z.string(), args: z.array(z.string()) });
type Command = z.infer<typeof Command>;

/** Whether an entry runs 10db's own bridge, wherever its app was; the builder may have added it by hand. */
const isOwn = ({ command, args }: Command): boolean =>
  command.endsWith(APP_NODE) && args.length === 1 && args[0]?.endsWith(APP_SCRIPT) === true;

/** The bridge of the app this daemon runs from; null from anywhere else, whose entry 10db couldn't tell as its own. */
export function appBridge(node: string, daemonDir: string): BridgeCommand | null {
  const script = join(daemonDir, 'builder-mcp.mjs');
  return isOwn({ command: node, args: [script] }) ? { node, script } : null;
}

const ClaudeSettings = z.object({ mcpServers: z.record(z.string(), z.unknown()).optional() });
const CodexServer = z.object({ transport: z.unknown() });
/** What `codex mcp get` says, with exit 1, when it has no server of the name. */
const CODEX_HAS_NONE = 'No MCP server named';

/** What a tool has under 10db's name: nothing, an entry of 10db's, or one that is somebody else's. */
type Found = Command | 'other' | null;

function foundOf(entry: unknown): Found {
  const parsed = Command.safeParse(entry);
  return parsed.success && isOwn(parsed.data) ? parsed.data : 'other';
}

/** Why a tool's entry could not be read or changed, in words Settings shows. */
class RegistrationError extends Error {
  override readonly name = 'RegistrationError';
}

interface CliRun {
  readonly ok: boolean;
  readonly stdout: string;
  /** Why it failed: the tool's own first line, never more, since a parser's message can quote the file. */
  readonly problem: string;
}

/**
 * Keeps 10db's MCP server in the builder's Claude Code and Codex settings while the switch is on, through each
 * tool's own `mcp add` and `mcp remove`. It touches only an entry that runs 10db's bridge.
 */
export function createMcpRegistration(
  deps: AgentServersOptions & {
    readonly home: string;
    /** The builder's login environment, which may move a tool's settings folder. */
    readonly env: Readonly<Record<string, string>>;
    readonly logger: Logger;
  },
): McpRegistration {
  const { bridge, home } = deps;
  const tools = Object.values(AgentSkillTool);
  const states = new Map<AgentSkillTool, AgentServer>();
  const stopping = new AbortController();
  let latest = 0;
  let work = Promise.resolve();

  // A relative folder names no one place, so the tool's default is meant.
  const folderFrom = (name: string): string | null => {
    const dir = deps.env[name];
    return dir !== undefined && isAbsolute(dir) ? dir : null;
  };
  const claudeFolder = folderFrom('CLAUDE_CONFIG_DIR');
  const codexFolder = folderFrom('CODEX_HOME');
  const claudeSettings = join(claudeFolder ?? home, '.claude.json');
  const env = Object.fromEntries(
    Object.entries({
      ...deps.env,
      HOME: home,
      CLAUDE_CONFIG_DIR: claudeFolder,
      CODEX_HOME: codexFolder,
    }).filter((entry): entry is [string, string] => entry[1] !== null),
  );

  /** Whether the tool has ever run here: 10db makes no settings for one the builder doesn't use. */
  const isUsed = (tool: AgentSkillTool): boolean => {
    switch (tool) {
      case AgentSkillTool.ClaudeCode:
        return existsSync(claudeSettings);
      case AgentSkillTool.Codex:
        return existsSync(codexFolder ?? join(home, '.codex'));
    }
  };

  const run = async (tool: AgentSkillTool, args: readonly string[]): Promise<CliRun> => {
    const cli = await deps.cliOf(tool);
    if (!cli.ready) throw new RegistrationError(cli.message);
    return new Promise((resolve) => {
      execFile(
        cli.path,
        ['mcp', ...args],
        {
          env,
          cwd: home,
          timeout: CLI_TIMEOUT_MS,
          killSignal: 'SIGKILL',
          signal: stopping.signal,
          maxBuffer: 1_000_000,
        },
        (error, stdout, stderr) => {
          const lines = `${stderr}\n${stdout}`
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line !== '');
          const said = lines.find((line) => line.startsWith('Error:')) ?? lines[0];
          resolve({
            ok: error === null,
            stdout,
            problem:
              error?.killed === true
                ? `It did not answer within ${String(CLI_TIMEOUT_MS / 1000)} seconds`
                : (said ?? error?.message ?? '').replace(/^Error: /, '').slice(0, 300),
          });
        },
      );
    });
  };
  const mustRun = async (tool: AgentSkillTool, args: readonly string[]): Promise<void> => {
    const done = await run(tool, args);
    if (!done.ok) throw new RegistrationError(done.problem);
  };

  const find = async (tool: AgentSkillTool): Promise<Found> => {
    switch (tool) {
      // `claude mcp get` starts the server to check on it, so the file is read instead; it is never written.
      case AgentSkillTool.ClaudeCode: {
        const text = await readFile(claudeSettings, 'utf8');
        let servers: z.infer<typeof ClaudeSettings>['mcpServers'];
        try {
          servers = ClaudeSettings.parse(JSON.parse(text)).mcpServers;
        } catch {
          throw new RegistrationError(`${claudeSettings} can't be read as Claude Code writes it`);
        }
        const entry = servers?.[BUILDER_MCP_SERVER];
        return entry === undefined ? null : foundOf(entry);
      }
      case AgentSkillTool.Codex: {
        const got = await run(tool, ['get', BUILDER_MCP_SERVER, '--json']);
        if (!got.ok) {
          // Any other failure could hide an entry, which `codex mcp add` would replace without a word.
          if (got.problem.includes(CODEX_HAS_NONE)) return null;
          throw new RegistrationError(got.problem);
        }
        return foundOf(CodexServer.parse(JSON.parse(got.stdout)).transport);
      }
    }
  };

  const scopeOf = (tool: AgentSkillTool): readonly string[] => {
    switch (tool) {
      case AgentSkillTool.ClaudeCode:
        return ['--scope', 'user'];
      case AgentSkillTool.Codex:
        return [];
    }
  };

  const settle = async (tool: AgentSkillTool, enabled: boolean): Promise<AgentServerState> => {
    if (!isUsed(tool)) return AgentServerState.NotInstalled;
    const found = await find(tool);
    if (found === 'other') return enabled ? AgentServerState.NameTaken : AgentServerState.NotAdded;
    const { node, script } = bridge;
    if (enabled && found?.command === node && found.args[0] === script)
      return AgentServerState.Added;
    if (found !== null) await mustRun(tool, ['remove', ...scopeOf(tool), BUILDER_MCP_SERVER]);
    if (!enabled) return AgentServerState.NotAdded;
    await mustRun(tool, ['add', ...scopeOf(tool), BUILDER_MCP_SERVER, '--', node, script]);
    return AgentServerState.Added;
  };

  const applyTo = async (tool: AgentSkillTool, enabled: boolean): Promise<AgentServer> => {
    try {
      return { tool, state: await settle(tool, enabled), reason: null };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (!stopping.signal.aborted)
        deps.logger.warn({ tool, error: reason }, "could not settle 10db's MCP server");
      return { tool, state: AgentServerState.Failed, reason };
    }
  };

  const check = (tool: AgentSkillTool): void => {
    states.set(tool, { tool, state: AgentServerState.Checking, reason: null });
  };
  for (const tool of tools) check(tool);

  return {
    apply(enabled) {
      latest += 1;
      const turn = latest;
      for (const tool of tools) check(tool);
      const isCurrent = (): boolean => turn === latest && !stopping.signal.aborted;
      work = work.then(async () => {
        for (const tool of tools) {
          if (!isCurrent()) return;
          const settled = await applyTo(tool, enabled);
          if (isCurrent()) states.set(tool, settled);
        }
      });
    },
    servers: () => [...states.values()],
    stop() {
      stopping.abort();
    },
  };
}
